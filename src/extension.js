// SPDX-License-Identifier: GPL-3.0-or-later
// Based on Foresight by pesader:
// https://github.com/pesader/gnome-shell-extension-foresight
// Foresight was based on Show Application View When Workspace Empty by fawtytoo:
// https://github.com/fawtytoo/GnomeShellExtensions

import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Gio from 'gi://Gio';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as WindowManager from 'resource:///org/gnome/shell/ui/windowManager.js';
import {Extension, InjectionManager} from 'resource:///org/gnome/shell/extensions/extension.js';

import {WorkspaceZoom} from './workspaceZoom.js';

// Window types that can occupy a workspace
const WORKSPACE_WINDOW_TYPES = [
    Meta.WindowType.NORMAL,
    Meta.WindowType.DIALOG,
    Meta.WindowType.MODAL_DIALOG,
];

class ForesightReborn {
    constructor(workspaceManager) {
        this._overviewActivatedByForesightReborn = false;
        this._workspaceManager = workspaceManager;
        this._currentWorkspace = this._workspaceManager.get_active_workspace();
        this._windowRemovalGeneration = 0;
        this._workspaceSwitchGeneration = 0;
        this._temporaryWindows = new Set();
        this._laterIds = new Set();
        this._closeAnimationTimeoutIds = new Set();
        this._mutterSettings = Gio.Settings.new('org.gnome.mutter');

        this._zoom = new WorkspaceZoom(
            workspace => workspace && !this._workspaceIsOccupied(workspace),
            () => this._overviewActivatedByForesightReborn
        );
        this._injections = new InjectionManager();
        this._installNavigation();
        this._connectSignals();
        this._ensureOverview();
    }

    _installNavigation() {
        const overview = Main.overview;
        const search = overview.searchController;
        // Shell dispatches quick repeated overlay presses through _shiftState.
        // Leave other callers (hot corner, panel and keybindings) untouched.
        const interceptSuper = (target, method) => {
            this._injections.overrideMethod(target, method, original => (...args) => {
                const hint = GObject.signal_get_invocation_hint(global.display);
                if (!hint || GObject.signal_name(hint.signal_id) !== 'overlay-key')
                    return original.apply(target, args);
                this._toggleGrid();
                return undefined;
            });
        };
        interceptSuper(overview, 'toggle');
        interceptSuper(overview._overview.controls, '_shiftState');

        // A vertical overview swipe settles directly at a snap point, bypassing
        // hide(). Keep the grid and Activities as the only empty-workspace stops.
        const tracker = overview._swipeTracker;
        this._injections.overrideMethod(
            tracker,
            'confirmSwipe',
            original => (distance, points, progress, cancel) => {
                if (overview.visible && progress >= 1 && !this._workspaceIsOccupied()) {
                    points = points.filter(point => point > 0);
                    cancel = Math.max(1, cancel);
                }
                original.call(tracker, distance, points, progress, cancel);
            }
        );

        this._injections.overrideMethod(search, '_onStageKeyPress', original => () => {
            // Let Shell clear search first and respect any nested modal.
            if (
                Main.modalCount <= 1 &&
                !search.searchActive &&
                this._isAppGridVisible() &&
                search._stageKeyController.get_key()[1] === Clutter.KEY_Escape
            ) {
                this._dismiss();
                return Clutter.EVENT_STOP;
            }
            return original.call(search);
        });

        this._injections.overrideMethod(overview, 'hide', original => {
            this._nativeHide = original.bind(overview);
            return () => {
                // Never obstruct session changes, drag handoff or failed grabs.
                if (
                    overview.visible &&
                    overview._modal &&
                    !overview._inXdndDrag &&
                    Main.sessionMode.hasOverview &&
                    !this._workspaceIsOccupied()
                ) {
                    this._restOnOverview();
                    return;
                }
                this._nativeHide();
            };
        });
    }

    _toggleGrid() {
        const overview = Main.overview;
        if (!overview.visible) overview.showApps();
        else if (overview.searchController.searchActive || this._isAppGridVisible())
            this._dismiss();
        else overview.dash.showAppsButton.checked = true;
    }

    _dismiss() {
        if (Main.overview.searchController.searchActive) Main.overview.searchController.reset();
        if (this._workspaceIsOccupied()) this._nativeHide();
        else this._restOnOverview();
    }

    _restOnOverview() {
        Main.overview.dash.showAppsButton.checked = false;
        this._overviewActivatedByForesightReborn = true;
    }

    _ensureOverview() {
        // Shell gestures can finish via _hideDone without calling hide().
        const generation = this._workspaceSwitchGeneration;
        this._runBeforeRedraw(() => {
            if (
                generation !== this._workspaceSwitchGeneration ||
                Main.overview.visible ||
                !Main.sessionMode.hasOverview ||
                Main.modalCount > 0 ||
                Main.layoutManager._startingUp ||
                this._zoom.switching
            )
                return;
            if (!this._workspaceIsOccupied()) this._showOverview();
        });
    }

    //
    // Signal Management
    //

    _connectSignals() {
        this._connectWorkspaceSignals();

        this._workspaceManager.connectObject(
            'workspace-switched',
            () => this._onWorkspaceSwitched(),
            this
        );

        Main.overview.connectObject(
            'hidden',
            () => {
                this._zoom.stopReturn();
                this._overviewActivatedByForesightReborn = false;
                this._ensureOverview();
            },
            this
        );
    }

    _disconnectSignals() {
        this._disconnectWorkspaceSignals();
        Main.overview.disconnectObject(this);
        this._workspaceManager.disconnectObject(this);
    }

    _connectWorkspaceSignals() {
        this._currentWorkspace.connectObject(
            'window-removed',
            (workspace, window) => this._onWindowRemoved(workspace, window),
            'window-added',
            (workspace, window) => this._onWindowAdded(workspace, window),
            this
        );

        for (const window of this._currentWorkspace.list_windows())
            if (this._isStartupWindow(window)) this._watchTemporaryWindow(window);
    }

    _disconnectWorkspaceSignals() {
        this._unwatchAllTemporaryWindows();
        this._currentWorkspace.disconnectObject(this);
    }

    //
    // Event Handlers
    //

    _onWindowAdded(workspace, window) {
        // Ignore windows not on current workspace
        if (workspace !== this._currentWorkspace) return;

        // Watch before checking eligibility. A splash may become a normal
        // window without another window-added event.
        if (this._isStartupWindow(window)) {
            this._watchTemporaryWindow(window);
            return;
        }

        if (!this._isWorkspaceWindow(window, true)) return;

        // Hide overview when a new window appears (if we activated it)
        if (Main.overview.visible) this._hideOverview();
    }

    _onWindowRemoved(workspace, window) {
        // Ignore windows not on current workspace
        if (workspace !== this._currentWorkspace) return;

        // The window can no longer change into a main application window, so
        // disconnect any temporary-window property watchers attached to it.
        this._unwatchTemporaryWindow(window);

        // Ignore invalid or temporary windows
        if (!this._isWorkspaceWindow(window)) return;

        // Use Shell's own exported animation duration. The compositor actor
        // may already be unavailable when window-removed is emitted, so its
        // signals and internal destroying set cannot be relied upon here.
        const generation = ++this._windowRemovalGeneration;
        const animationTime =
            window.get_window_type() === Meta.WindowType.NORMAL
                ? WindowManager.DESTROY_WINDOW_ANIMATION_TIME
                : WindowManager.DIALOG_DESTROY_WINDOW_ANIMATION_TIME;
        this._runAfterDelay(animationTime, () => {
            if (generation !== this._windowRemovalGeneration || !this._workspaceManager) return;

            if (this._workspaceIsOccupied()) return;
            if (this._zoom.switching)
                this._checkWorkspaceSwitchComplete(++this._workspaceSwitchGeneration);
            else this._showOverview();
        });
    }

    _onWorkspaceSwitched() {
        this._windowRemovalGeneration++;

        // Reconnect signals to the new active workspace
        this._disconnectWorkspaceSignals();
        this._currentWorkspace = this._workspaceManager.get_active_workspace();
        this._connectWorkspaceSignals();

        // Opening the overview directly from workspace-switched interrupts
        // keyboard and scroll-based navigation. Check on each redraw and react
        // as soon as Shell's workspace animation has completed.
        const generation = ++this._workspaceSwitchGeneration;
        this._checkWorkspaceSwitchComplete(generation);
    }

    //
    // Helper Methods
    //

    _workspaceIsOccupied(workspace = this._currentWorkspace) {
        // Mutter hides windows on inactive workspaces until a swipe commits.
        // Minimized windows should still count as hidden during the preview.
        const inactive = workspace !== this._currentWorkspace;
        return workspace
            .list_windows()
            .some(
                window =>
                    (!inactive || !window.minimized) && this._isWorkspaceWindow(window, inactive)
            );
    }

    _isAppGridVisible() {
        return Main.overview.dash.showAppsButton.checked;
    }

    _checkWorkspaceSwitchComplete(generation) {
        this._runBeforeRedraw(() => {
            // Ignore callbacks queued by an earlier switch or before disable.
            if (generation !== this._workspaceSwitchGeneration || !this._workspaceManager) return;

            // GNOME Shell does not expose a public workspace-animation
            // completion signal. This internal flag is used only to postpone
            // the check; if it disappears in a future Shell version, Foresight
            // Reborn safely falls back to checking on the next redraw.
            if (Main.wm._switchInProgress || this._zoom.switching) {
                this._checkWorkspaceSwitchComplete(generation);
                return;
            }

            if (this._workspaceIsOccupied()) {
                this._zoom.cancel();
                if (!this._isAppGridVisible() && !this._zoom.finishReturn()) this._hideOverview();
            } else {
                this._showOverview();
            }
        });
    }

    _runBeforeRedraw(callback) {
        const laters = global.compositor.get_laters();
        const laterId = laters.add(Meta.LaterType.BEFORE_REDRAW, () => {
            this._laterIds.delete(laterId);
            callback();
            return false;
        });
        this._laterIds.add(laterId);
    }

    _runAfterDelay(delay, callback) {
        const timeoutId = setTimeout(() => {
            this._closeAnimationTimeoutIds.delete(timeoutId);
            callback();
        }, delay);
        this._closeAnimationTimeoutIds.add(timeoutId);
    }

    _showOverview() {
        // A delayed close must never claim an overview the user already opened.
        if (Main.overview.visible) return;

        if (!this._zoom.commit()) Main.overview.show();
        this._overviewActivatedByForesightReborn = true;
    }

    _hideOverview() {
        if (this._overviewActivatedByForesightReborn) this._nativeHide();
    }

    _isWorkspaceWindow(window, includeHidden = false) {
        // Check if window type is valid
        if (!WORKSPACE_WINDOW_TYPES.includes(window.get_window_type())) return false;

        // Shortcut launches and swipe previews can involve temporarily hidden windows.
        if (!includeHidden && window.is_hidden()) return false;

        // GNOME and applications use this standard hint for utility windows,
        // splash screens, and other windows that should not represent an open
        // application in the workspace UI.
        if (window.is_skip_taskbar()) return false;

        // If workspaces are limited to primary monitor, skip secondary monitor windows
        const isWorkspacesOnPrimaryOnly = this._mutterSettings.get_boolean(
            'workspaces-only-on-primary'
        );
        if (isWorkspacesOnPrimaryOnly && !window.is_on_primary_monitor()) return false;

        return true;
    }

    _isStartupWindow(window) {
        const type = window.get_window_type();
        if (type === Meta.WindowType.SPLASHSCREEN) return true;
        return WORKSPACE_WINDOW_TYPES.includes(type) && window.is_skip_taskbar();
    }

    _watchTemporaryWindow(window) {
        if (this._temporaryWindows.has(window)) return;

        const recheckWindow = () => {
            if (window.get_workspace() !== this._currentWorkspace) return;
            if (this._isStartupWindow(window)) return;

            this._unwatchTemporaryWindow(window);
            if (this._isWorkspaceWindow(window, true) && Main.overview.visible)
                this._hideOverview();
        };

        window.connectObject(
            'notify::window-type',
            recheckWindow,
            'notify::skip-taskbar',
            recheckWindow,
            this
        );
        this._temporaryWindows.add(window);
    }

    _unwatchTemporaryWindow(window) {
        // Remove every property watcher registered above. This is called when
        // a temporary window becomes a normal window, is removed, leaves the
        // active workspace, or the extension is disabled.
        if (!this._temporaryWindows.has(window)) return;

        window.disconnectObject(this);
        this._temporaryWindows.delete(window);
    }

    _unwatchAllTemporaryWindows() {
        for (const window of [...this._temporaryWindows]) this._unwatchTemporaryWindow(window);
    }

    _removeLaters() {
        const laters = global.compositor.get_laters();
        for (const laterId of this._laterIds) laters.remove(laterId);
        this._laterIds.clear();
    }

    _removeCloseAnimationTimeouts() {
        for (const timeoutId of this._closeAnimationTimeoutIds) clearTimeout(timeoutId);
        this._closeAnimationTimeoutIds.clear();
    }

    //
    // Lifecycle
    //

    destroy() {
        this._injections.clear();
        this._zoom.destroy();
        this._disconnectSignals();
        this._removeLaters();
        this._removeCloseAnimationTimeouts();

        this._windowRemovalGeneration++;
        this._workspaceSwitchGeneration++;

        // Clean up all references
        this._overviewActivatedByForesightReborn = null;
        this._workspaceManager = null;
        this._currentWorkspace = null;
        this._mutterSettings = null;
        this._temporaryWindows = null;
        this._laterIds = null;
        this._closeAnimationTimeoutIds = null;
    }
}

export default class ForesightRebornExtension extends Extension {
    enable() {
        this._ForesightReborn = new ForesightReborn(global.workspace_manager);
    }

    disable() {
        this._ForesightReborn.destroy();
        this._ForesightReborn = null;
    }
}
