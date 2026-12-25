// SPDX-License-Identifier: GPL-3.0-or-later

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

// Both the desktop's MonitorGroup and the overview's WorkspacesDisplay feed
// Shell's shared workspace adjustment, including the easing after finger lift.
export class WorkspaceZoom {
    constructor(isEmpty, ownsOverview) {
        this._isEmpty = isEmpty;
        this._ownsOverview = ownsOverview;
        const controls = Main.overview._overview?.controls;
        if (
            !controls?._workspaceAdjustment ||
            !controls._stateAdjustment ||
            !controls._workspacesDisplay ||
            !controls.prepareToEnterOverview ||
            !Main.overview._gestureUpdate ||
            !Main.overview._gestureEnd
        )
            return;

        this._controls = controls;
        this._position = controls._workspaceAdjustment;
        this._state = controls._stateAdjustment;
        this._position.connectObject('notify::value', () => this._update(), this);
    }

    get switching() {
        if (!this._controls) return false;
        if (Main.wm._workspaceAnimation?._switchData) return true;
        return (
            this._ownsOverview() &&
            !Main.overview.dash.showAppsButton.checked &&
            (this._controls._workspacesDisplay._gestureActive ||
                !!this._position.get_transition('value'))
        );
    }

    _update() {
        const data = Main.wm._workspaceAnimation?._switchData;
        if (Main.overview.visible) {
            this._updateReturn();
            return;
        }

        if (!data || Main.wm._workspaceAnimation.movingWindow) return;
        const group = data.monitors.find(m => m.index === Main.layoutManager.primaryIndex);
        if (!group?.getSnapPoints || !group.findClosestWorkspace) return;

        // Keyboard shortcuts can jump over several workspaces. Interpolate
        // between the actual two displayed groups, including vertical layouts.
        const points = group.getSnapPoints();
        const p = group.progress;
        const right = points.findIndex(point => point >= p);
        if (right < 0 || points.length < 2) return;
        const left = Math.max(0, right - 1);
        const active = global.workspace_manager.get_active_workspace();
        // Key repeats can replace a monitor group before its zoom settles.
        // Carry the last frame into the replacement instead of snapping to zero.
        if (this._preview && this._preview.group !== group) {
            const initialZoom = this._state.value;
            this.cancel();
            this._begin(data, group, initialZoom);
        }
        const level = point => {
            const ws = group.findClosestWorkspace(point);
            // A desktop switch starts unzoomed, even on a manually dismissed
            // empty workspace. For non-gesture switches active is already "to".
            if (data.inProgress ? ws !== active : ws === active)
                return this._preview?.initialZoom ?? 0;
            return this._isEmpty(ws) ? 1 : 0;
        };
        const fraction = left === right ? 1 : (p - points[left]) / (points[right] - points[left]);
        const zoom = (1 - fraction) * level(points[left]) + fraction * level(points[right]);
        if (!this._preview && (zoom <= 0 || zoom >= 1 || this._state.gestureInProgress)) return;
        if (!this._preview) this._begin(data, group);
        this._state.value = zoom;
    }

    _updateReturn() {
        if (
            !this._ownsOverview() ||
            Main.overview.animationInProgress ||
            Main.overview.dash.showAppsButton.checked ||
            Main.overview.searchController?.searchActive ||
            (this._state.gestureInProgress && !this._returning) ||
            this._state.get_transition('value')
        )
            return;

        const p = this._position.value;
        const transition = this._position.get_transition('value');
        const swiping = this._controls._workspacesDisplay._gestureActive;
        if (!transition && !swiping && !this._returning) return;
        const level = index =>
            this._isEmpty(global.workspace_manager.get_workspace_by_index(index)) ? 1 : 0;
        let zoom;
        if (transition && !swiping) {
            const interval = transition.get_interval();
            const start = interval.peek_initial_value();
            const end = interval.peek_final_value();
            if (this._transition !== transition) {
                this._transition = transition;
                this._initialZoom = this._state.value;
            }
            const t = start === end ? 1 : (p - start) / (end - start);
            zoom = this._initialZoom + (level(end) - this._initialZoom) * t;
        } else {
            const fraction = p - Math.floor(p);
            zoom = level(Math.floor(p)) * (1 - fraction) + level(Math.ceil(p)) * fraction;
        }

        // Fractional overview states require Shell's interpolated layout.
        this._returning = zoom > 0 && zoom < 1;
        this._state.gestureInProgress = this._returning;
        this._state.value = zoom;
        if (!this._returning) this._transition = null;
    }

    finishReturn() {
        // hide() would start a second, full-length transition at zero zoom.
        if (
            !this._controls ||
            !this._ownsOverview() ||
            Main.overview.animationInProgress ||
            this._state.value !== 0 ||
            this._state.gestureInProgress
        )
            return false;
        Main.overview._gestureEnd(null, 0, 0);
        return true;
    }

    stopReturn() {
        if (!this._returning) return;
        this._returning = false;
        this._transition = null;
        this._state.gestureInProgress = false;
        if (!this._state.get_transition('value')) this._state.value = Main.overview.visible ? 1 : 0;
    }

    _begin(data, group, initialZoom = 0) {
        // Emitting 'showing' here would tear down Shell's horizontal swipe
        // controller. Map only the visuals until the controller releases its grab.
        const origin = global.workspace_manager.get_active_workspace();
        this._preview = {group, initialZoom, monitors: data.monitors.map(m => [m, m.opacity])};
        group.connectObject(
            'destroy',
            () => {
                this._preview.group = null;
                this._preview.monitors = [];
                // A cancelled swipe emits no workspace-switched signal.
                if (!data.inProgress && global.workspace_manager.get_active_workspace() === origin)
                    this.cancel();
            },
            this
        );
        this._controls.prepareToEnterOverview();
        for (const view of this._controls._workspacesDisplay._workspacesViews)
            view.startTouchGesture();
        this._state.gestureInProgress = true;
        Main.layoutManager.showOverview();
        for (const monitor of data.monitors) monitor.opacity = 0;
    }

    commit() {
        if (!this._preview || this._preview.group || Main.overview.visible) return false;
        this._preview = null;
        for (const view of this._controls._workspacesDisplay._workspacesViews)
            view.endTouchGesture();
        Main.overview._gestureUpdate(null, 1);
        Main.overview._gestureEnd(null, 0, 1);
        return true;
    }

    cancel() {
        if (!this._preview) return;
        const {group, monitors} = this._preview;
        this._preview = null;
        group?.disconnectObject(this);
        for (const [monitor, opacity] of monitors) monitor.opacity = opacity;
        this._state.gestureInProgress = false;
        if (Main.overview.visible) return;
        this._state.value = 0;
        this._controls.prepareToLeaveOverview();
        Main.layoutManager.hideOverview();
    }

    destroy() {
        this._position?.disconnectObject(this);
        this.stopReturn();
        this.cancel();
    }
}
