import {afterEach, beforeEach, expect, jest, mock, test} from 'bun:test';

const WindowType = {NORMAL: 0, DIALOG: 3, MODAL_DIALOG: 4, UTILITY: 7, SPLASHSCREEN: 8};

function signals() {
    const handlers = new Map();
    return {
        connectObject(...args) {
            for (let i = 0; i < args.length - 1; i += 2) handlers.set(args[i], args[i + 1]);
        },
        disconnectObject() {
            handlers.clear();
        },
        emit(name, ...args) {
            handlers.get(name)?.(this, ...args);
        },
        handlers,
    };
}

const overview = {
    ...signals(),
    toggle() {
        if (this.visible) this.hide();
        else this.show();
    },
    _modal: true,
    _swipeTracker: {confirmSwipe: mock(() => {})},
    showApps() {
        this.show();
        this.dash.showAppsButton.checked = true;
    },
    searchController: {
        searchActive: false,
        reset() {
            this.searchActive = false;
        },
        _stageKeyController: {get_key: () => [0, 27]},
        _onStageKeyPress() {
            if (this.searchActive) this.reset();
            else overview.hide();
        },
    },
    dash: {showAppsButton: {checked: false}},
    show: mock(() => {
        overview.visible = true;
    }),
    hide: mock(() => {
        overview.dash.showAppsButton.checked = false;
        overview.visible = false;
        overview.emit('hidden');
    }),
};

const nativeHide = overview.hide;
mock.module('gi://Clutter', () => ({default: {KEY_Escape: 27, EVENT_STOP: true}}));
let displaySignal;
mock.module('gi://GObject', () => ({
    default: {
        signal_get_invocation_hint: () => displaySignal && {signal_id: displaySignal},
        signal_name: id => id,
    },
}));
mock.module('gi://Meta', () => ({default: {WindowType, LaterType: {BEFORE_REDRAW: 1}}}));
let primaryOnly;
const wm = {};
const closeDuration = 100;
mock.module('gi://Gio', () => ({
    default: {
        Settings: {
            new: () => ({
                get_boolean: key => key === 'workspaces-only-on-primary' && primaryOnly,
            }),
        },
    },
}));
const layoutManager = {primaryIndex: 0, showOverview: mock(() => {}), hideOverview: mock(() => {})};
mock.module('resource:///org/gnome/shell/ui/main.js', () => ({
    overview,
    wm,
    layoutManager,
    modalCount: 0,
    sessionMode: {hasOverview: true},
}));
mock.module('resource:///org/gnome/shell/ui/windowManager.js', () => ({
    DESTROY_WINDOW_ANIMATION_TIME: closeDuration,
    DIALOG_DESTROY_WINDOW_ANIMATION_TIME: closeDuration,
}));
mock.module('resource:///org/gnome/shell/extensions/extension.js', () => ({
    Extension: class {},
    InjectionManager: class {
        restores = [];
        clear() {
            for (const restore of this.restores) restore();
        }
        overrideMethod(target, name, create) {
            const original = target[name];
            this.restores.push(() => (target[name] = original));
            target[name] = create(original);
        }
    },
}));

const {default: Extension} = await import('../src/extension.js');

let extension, workspace;
const redraws = new Set();

function redraw(frame = [...redraws]) {
    for (const callback of frame) if (redraws.delete(callback)) callback();
}

function makeWindow(props = {}) {
    return {
        ...signals(),
        type: WindowType.NORMAL,
        skip: false,
        primary: true,
        ...props,
        get_workspace: () => workspace,
        get_title() {
            return this.title;
        },
        get_wm_class() {
            return this.wmClass;
        },
        get_sandboxed_app_id() {
            return this.appId;
        },
        get_gtk_application_id: () => null,
        get_window_type() {
            return this.type;
        },
        is_hidden: () => false,
        is_on_primary_monitor() {
            return this.primary;
        },
        is_skip_taskbar() {
            return this.skip;
        },
    };
}

beforeEach(() => {
    jest.useFakeTimers();
    displaySignal = null;
    overview.searchController.searchActive = false;
    primaryOnly = false;
    wm._switchInProgress = false;
    workspace = {...signals(), list_windows: () => []};
    global.workspace_manager = {...signals(), get_active_workspace: () => workspace};
    global.compositor = {
        get_laters: () => ({
            add(type, callback) {
                redraws.add(callback);
                return callback;
            },
            remove(callback) {
                redraws.delete(callback);
            },
        }),
    };
    overview.visible = false;
    overview._overview = {controls: {}};
    overview.show.mockClear();
    nativeHide.mockClear();
    extension = new Extension();
    extension.enable();
});

afterEach(() => {
    extension?.disable();
    jest.useRealTimers();
    redraws.clear();
    delete global.compositor;
    delete overview._overview;
    delete overview._gestureUpdate;
    delete overview._gestureEnd;
    delete wm._workspaceAnimation;
    overview.dash.showAppsButton.checked = false;
    delete global.workspace_manager;
});

function beginSwitch(...windows) {
    workspace = {...signals(), list_windows: () => windows};
    global.workspace_manager.emit('workspace-switched');
}

function switchTo(...windows) {
    beginSwitch(...windows);
    redraw();
}

const updater = {title: 'Discord Updater', wmClass: 'discord', appId: 'com.discordapp.Discord'};

test('a normal window occupies its workspace', () => {
    switchTo(makeWindow());
    expect(overview.show).not.toHaveBeenCalled();
});

test('Steam sign-in occupies its workspace', () => {
    switchTo(makeWindow({title: 'Sign in to Steam', wmClass: 'steam'}));
    expect(overview.show).not.toHaveBeenCalled();
});

test('a pending close cannot open Activities during a switch to an empty workspace', () => {
    const win = makeWindow();
    switchTo(win);
    workspace.list_windows = () => [];
    workspace.emit('window-removed', win);
    wm._switchInProgress = true;
    switchTo();
    jest.advanceTimersByTime(closeDuration);
    expect(overview.show).not.toHaveBeenCalled();

    wm._switchInProgress = false;
    redraw();
    expect(overview.show).toHaveBeenCalledTimes(1);
});

test('rapid switches skip empty workspaces until the final destination settles', () => {
    wm._switchInProgress = true;
    switchTo();
    beginSwitch(makeWindow());
    const staleCallbacks = [...redraws];
    beginSwitch();

    wm._switchInProgress = false;
    redraw(staleCallbacks);
    expect(overview.show).not.toHaveBeenCalled();
    redraw();
    expect(overview.show).toHaveBeenCalledTimes(1);
});

test('launching an app leaves a manually reopened overview alone', () => {
    switchTo(makeWindow());
    overview.show();
    overview.hide();
    nativeHide.mockClear();
    overview.visible = true;
    workspace.emit('window-added', makeWindow());
    expect(nativeHide).not.toHaveBeenCalled();
});

test('a replacement during the close animation prevents an overview flash', () => {
    const win = makeWindow();
    switchTo(win);
    workspace.list_windows = () => [];
    workspace.emit('window-removed', win);
    jest.advanceTimersByTime(closeDuration - 1);
    const replacement = makeWindow();
    workspace.list_windows = () => [replacement];
    workspace.emit('window-added', replacement);
    jest.advanceTimersByTime(1);
    expect(overview.show).not.toHaveBeenCalled();
});

test('secondary windows count only when workspaces span all monitors', () => {
    const secondary = makeWindow({primary: false});
    primaryOnly = true;
    switchTo(secondary);
    expect(overview.visible).toBe(true);
    primaryOnly = false;
    switchTo(secondary);
    expect(overview.visible).toBe(false);
});

test.each([{type: WindowType.UTILITY}, {type: WindowType.SPLASHSCREEN}, {skip: true}])(
    'ignores %j on switch',
    props => {
        switchTo(makeWindow(props));
        expect(overview.show).toHaveBeenCalledTimes(1);
    }
);

test.each(['window-type', 'skip-taskbar'])('waits for both hints when %s changes first', first => {
    switchTo();
    const splash = makeWindow({type: WindowType.SPLASHSCREEN, skip: true});
    workspace.emit('window-added', splash);
    const order = ['window-type', 'skip-taskbar'];
    if (first === 'skip-taskbar') order.reverse();
    for (const property of order) {
        expect(nativeHide).not.toHaveBeenCalled();
        if (property === 'window-type') splash.type = WindowType.NORMAL;
        else splash.skip = false;
        splash.emit(`notify::${property}`);
    }
    expect(nativeHide).toHaveBeenCalledTimes(1);
    expect(splash.handlers.size).toBe(0);
});

test('a normal Discord updater hides the overview immediately', () => {
    switchTo();
    const win = makeWindow(updater);
    workspace.emit('window-added', win);
    expect(nativeHide).toHaveBeenCalledTimes(1);
    expect(win.handlers.size).toBe(0);
});

test('an updater marked skip-taskbar stays ignored even when its title changes', () => {
    switchTo();
    const win = makeWindow({...updater, skip: true});
    workspace.emit('window-added', win);
    win.title = 'Discord';
    win.emit('notify::title');
    expect(nativeHide).not.toHaveBeenCalled();
    win.skip = false;
    win.emit('notify::skip-taskbar');
    expect(nativeHide).toHaveBeenCalledTimes(1);
});

test('watchers are removed on removal and workspace switch', () => {
    const splash = makeWindow({skip: true});
    switchTo(splash);
    expect(splash.handlers.size).toBeGreaterThan(0);
    workspace.emit('window-removed', splash);
    expect(splash.handlers.size).toBe(0);
    workspace.emit('window-added', splash);
    switchTo();
    expect(splash.handlers.size).toBe(0);
});

test('a normal updater keeps the workspace occupied until it closes', () => {
    const win = makeWindow(updater);
    const other = makeWindow();
    switchTo(win, other);
    workspace.list_windows = () => [win];
    workspace.emit('window-removed', other);
    jest.advanceTimersByTime(closeDuration);
    expect(overview.show).not.toHaveBeenCalled();
    workspace.list_windows = () => [];
    workspace.emit('window-removed', win);
    jest.advanceTimersByTime(closeDuration);
    expect(overview.show).toHaveBeenCalledTimes(1);
});

// pesader/gnome-shell-extension-foresight#9
test('a game dismisses the overview opened after its Steam launcher closes', () => {
    const launcher = makeWindow({title: 'Launching...', wmClass: 'steam'});
    switchTo(launcher);
    expect(overview.visible).toBe(false);

    workspace.list_windows = () => [];
    workspace.emit('window-removed', launcher);
    // Let the mocked close animation finish before the separate game window appears.
    jest.advanceTimersByTime(closeDuration);
    expect(overview.visible).toBe(true);

    const game = makeWindow({title: 'Blaster Master Zero 2'});
    workspace.list_windows = () => [game];
    workspace.emit('window-added', game);
    expect(overview.visible).toBe(false);
});

test('a remaining native splash does not block the last real window closing', () => {
    const win = makeWindow();
    const splash = makeWindow({type: WindowType.SPLASHSCREEN});
    switchTo(win, splash);
    workspace.list_windows = () => [splash];
    workspace.emit('window-removed', win);
    jest.advanceTimersByTime(closeDuration);
    expect(overview.show).toHaveBeenCalledTimes(1);
    splash.type = WindowType.DIALOG;
    splash.emit('notify::window-type');
    expect(nativeHide).toHaveBeenCalledTimes(1);
});

test('a splash becoming interactive leaves a manual overview alone', () => {
    const win = makeWindow();
    const splash = makeWindow({skip: true});
    switchTo(win, splash);
    overview.visible = true;
    workspace.list_windows = () => [splash];
    workspace.emit('window-removed', win);
    jest.advanceTimersByTime(closeDuration);
    splash.skip = false;
    splash.emit('notify::skip-taskbar');
    expect(nativeHide).not.toHaveBeenCalled();
});

test('disabling disconnects startup signals', () => {
    const splash = makeWindow({type: WindowType.SPLASHSCREEN});
    switchTo(splash);
    extension.disable();
    extension = null;
    expect(splash.handlers.size).toBe(0);
});

function setupZoom() {
    extension.disable();
    const position = {...signals(), value: 0, get_transition: () => null};
    const state = {value: 0, get_transition: () => null};
    const display = {_workspacesViews: [], _gestureActive: false};
    const controls = {
        _workspaceAdjustment: position,
        _stateAdjustment: state,
        _workspacesDisplay: display,
        prepareToEnterOverview: mock(() => {}),
        prepareToLeaveOverview: mock(() => {}),
    };
    overview._overview = {controls};
    overview._gestureUpdate = mock(() => (overview.visible = true));
    overview._gestureEnd = mock(() => (state.gestureInProgress = false));
    wm._workspaceAnimation = {};
    extension.enable();

    const origin = workspace;
    const destination = {...signals(), list_windows: () => []};
    const spaces = [origin, destination];
    global.workspace_manager.get_workspace_by_index = i => spaces[i];
    const group = {
        ...signals(),
        index: 0,
        opacity: 255,
        getSnapPoints: () => [0, 1],
        findClosestWorkspace: point => spaces[Math.round(point)],
    };
    function move(p) {
        group.progress = p;
        position.value = p;
        position.emit('notify::value');
    }
    function activate(ws) {
        workspace = ws;
        global.workspace_manager.emit('workspace-switched');
    }
    function finish() {
        wm._workspaceAnimation._switchData = null;
        group.emit('destroy');
        redraw();
    }
    return {position, state, display, group, origin, destination, move, activate, finish};
}

test('a desktop swipe tracks both directions and can cancel without switching', () => {
    const {group, move, state, finish} = setupZoom();
    wm._workspaceAnimation._switchData = {monitors: [group]};
    move(0.75);
    expect(state.value).toBe(0.75);
    expect(overview.visible).toBe(false);
    move(0.25);
    expect(state.value).toBe(0.25);
    move(0);
    finish();
    expect(state.gestureInProgress).toBe(false);
    expect(overview._gestureUpdate).not.toHaveBeenCalled();
    expect(layoutManager.hideOverview).toHaveBeenCalled();
});

test('a discrete switch hands off the zoom once, after the workspace grab ends', () => {
    const {group, move, state, activate, destination, finish} = setupZoom();
    activate(destination);
    wm._workspaceAnimation._switchData = {monitors: [group], inProgress: true};
    move(0.5);
    expect(state.value).toBe(0.5);
    redraw();
    expect(overview.visible).toBe(false);
    move(1);
    finish();
    expect(overview._gestureEnd).toHaveBeenCalledWith(null, 0, 1);
    expect(overview.show).not.toHaveBeenCalled();
    destination.emit('window-added', makeWindow());
    expect(nativeHide).toHaveBeenCalledTimes(1);
});

test('inactive windows count during swipes even when Mutter hides them', () => {
    const {group, move, state, destination, display, origin, activate} = setupZoom();
    destination.list_windows = () => [makeWindow({is_hidden: () => true})];
    wm._workspaceAnimation._switchData = {monitors: [group]};
    move(0.5);
    expect(state.value).toBe(0);
    wm._workspaceAnimation._switchData = null;
    activate(origin);
    redraw();
    display._gestureActive = true;
    state.value = 1;
    move(0.5);
    expect(state.value).toBe(0.5);
    move(0);
    expect(state.value).toBe(1);
    expect(state.gestureInProgress).toBe(false);
});

test('disable restores all monitor actors and disconnects the adjustment', () => {
    const {group, move, state, position} = setupZoom();
    const secondary = {index: 1, opacity: 213};
    wm._workspaceAnimation._switchData = {monitors: [group, secondary]};
    move(0.5);
    expect(secondary.opacity).toBe(0);
    extension.disable();
    extension = null;
    expect(secondary.opacity).toBe(213);
    expect(group.opacity).toBe(255);
    expect(state.value).toBe(0);
    expect(position.handlers.size).toBe(0);
    expect(group.handlers.size).toBe(0);
});

test('a return switch follows the whole interval and releases the overview at zero', () => {
    const {state, position, move, origin, destination, activate} = setupZoom();
    activate(origin);
    redraw();
    state.value = 1;
    destination.list_windows = () => [makeWindow()];
    global.workspace_manager.get_workspace_by_index = i => (i === 3 ? destination : origin);
    const transition = {
        get_interval: () => ({peek_initial_value: () => 0, peek_final_value: () => 3}),
    };
    position.get_transition = () => transition;
    activate(destination);
    move(1.5);
    redraw();
    expect(state.value).toBe(0.5);
    expect(nativeHide).not.toHaveBeenCalled();
    move(3);
    position.get_transition = () => null;
    redraw();
    expect(overview._gestureEnd).toHaveBeenCalledWith(null, 0, 0);
});

test.each(['manual', 'app grid'])('leaves the %s overview alone during a swipe', mode => {
    const {state, display, origin, destination, activate, move} = setupZoom();
    overview.visible = mode === 'manual';
    activate(origin);
    redraw();
    overview.dash.showAppsButton.checked = mode === 'app grid';
    state.value = mode === 'manual' ? 1 : 2;
    display._gestureActive = true;
    destination.list_windows = () => [makeWindow()];
    move(0.5);
    expect(state.value).toBe(mode === 'manual' ? 1 : 2);
    activate(destination);
    display._gestureActive = false;
    redraw();
    expect(nativeHide).not.toHaveBeenCalled();
    expect(overview._gestureEnd).not.toHaveBeenCalled();
});

test('an interrupted shortcut carries the current zoom into the next switch', () => {
    const {state, group, activate, destination, move, position} = setupZoom();
    activate(destination);
    wm._workspaceAnimation._switchData = {monitors: [group], inProgress: true};
    move(0.4);
    group.emit('destroy');
    const next = {...signals(), list_windows: () => []};
    activate(next);
    const replacement = {
        ...group,
        ...signals(),
        opacity: 255,
        progress: 0,
        findClosestWorkspace: point => (point === 0 ? destination : next),
    };
    wm._workspaceAnimation._switchData = {monitors: [replacement], inProgress: true};
    position.emit('notify::value');
    expect(state.value).toBe(0.4);
    replacement.progress = 0.5;
    position.emit('notify::value');
    expect(state.value).toBeCloseTo(0.7);
    replacement.emit('destroy');
    wm._workspaceAnimation._switchData = null;
    redraw();
    expect(overview._gestureEnd).toHaveBeenCalledTimes(1);
});

function superKey() {
    displaySignal = 'overlay-key';
    overview.toggle();
    displaySignal = null;
}

function escapeKey() {
    overview.searchController._onStageKeyPress();
}

test.each([superKey, escapeKey])('grid dismissal uses the current workspace via %p', dismiss => {
    switchTo(makeWindow());
    superKey();
    expect(overview.dash.showAppsButton.checked).toBe(true);
    switchTo();
    dismiss();
    expect(overview.dash.showAppsButton.checked).toBe(false);
    expect(overview.visible).toBe(true);
    superKey();
    switchTo(makeWindow());
    expect(overview.dash.showAppsButton.checked).toBe(true);
    dismiss();
    expect(overview.visible).toBe(false);
});

test('Super opens the grid from manual Activities and dismisses search directly', () => {
    switchTo(makeWindow());
    overview.show();
    superKey();
    expect(overview.dash.showAppsButton.checked).toBe(true);
    overview.searchController.searchActive = true;
    superKey();
    expect(overview.searchController.searchActive).toBe(false);
    expect(overview.visible).toBe(false);
});

test('Escape clears search before leaving the grid', () => {
    switchTo(makeWindow());
    superKey();
    overview.searchController.searchActive = true;
    escapeKey();
    expect(overview.searchController.searchActive).toBe(false);
    expect(overview.dash.showAppsButton.checked).toBe(true);
    escapeKey();
    expect(overview.visible).toBe(false);
});

test('empty workspaces resist Escape, clicks and hot corner dismissal until disable', () => {
    redraw();
    expect(overview.visible).toBe(true);
    escapeKey();
    overview.hide();
    overview.toggle();
    expect(nativeHide).not.toHaveBeenCalled();
    extension.disable();
    extension = null;
    overview.hide();
    expect(overview.visible).toBe(false);
});

test('a gesture bypassing hide restores Activities only if still empty', () => {
    switchTo();
    nativeHide();
    redraw();
    expect(overview.visible).toBe(true);
    nativeHide();
    workspace.list_windows = () => [makeWindow()];
    redraw();
    expect(overview.visible).toBe(false);
});

test('vertical swipes can reach the desktop only on occupied workspaces', () => {
    const {confirmSwipe} = overview._swipeTracker;
    switchTo();
    confirmSwipe(800, [0, 1, 2], 1, 0);
    const tracker = overview._swipeTracker;
    switchTo(makeWindow());
    overview.show();
    confirmSwipe(800, [0, 1, 2], 1, 0);
    extension.disable();
    extension = null;
    expect(tracker.confirmSwipe).toHaveBeenNthCalledWith(1, 800, [1, 2], 1, 1);
    expect(tracker.confirmSwipe).toHaveBeenNthCalledWith(2, 800, [0, 1, 2], 1, 0);
});
