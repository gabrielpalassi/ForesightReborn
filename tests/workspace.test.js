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
    dash: {showAppsButton: {checked: false}},
    show: mock(() => {
        overview.visible = true;
    }),
    hide: mock(() => {
        overview.visible = false;
        overview.emit('hidden');
    }),
};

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
mock.module('resource:///org/gnome/shell/ui/main.js', () => ({overview, wm}));
mock.module('resource:///org/gnome/shell/ui/windowManager.js', () => ({
    DESTROY_WINDOW_ANIMATION_TIME: closeDuration,
    DIALOG_DESTROY_WINDOW_ANIMATION_TIME: closeDuration,
}));
mock.module('resource:///org/gnome/shell/extensions/extension.js', () => ({Extension: class {}}));

const {default: Extension} =
    await import('../foresight-reborn@gabrielpalassi.github.io/extension.js');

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
    overview.show.mockClear();
    overview.hide.mockClear();
    extension = new Extension();
    extension.enable();
});

afterEach(() => {
    extension?.disable();
    jest.useRealTimers();
    redraws.clear();
    delete global.compositor;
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
    switchTo();
    overview.hide();
    overview.hide.mockClear();
    overview.visible = true;
    workspace.emit('window-added', makeWindow());
    expect(overview.hide).not.toHaveBeenCalled();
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
        expect(overview.hide).not.toHaveBeenCalled();
        if (property === 'window-type') splash.type = WindowType.NORMAL;
        else splash.skip = false;
        splash.emit(`notify::${property}`);
    }
    expect(overview.hide).toHaveBeenCalledTimes(1);
    expect(splash.handlers.size).toBe(0);
});

test('a normal Discord updater hides the overview immediately', () => {
    switchTo();
    const win = makeWindow(updater);
    workspace.emit('window-added', win);
    expect(overview.hide).toHaveBeenCalledTimes(1);
    expect(win.handlers.size).toBe(0);
});

test('an updater marked skip-taskbar stays ignored even when its title changes', () => {
    switchTo();
    const win = makeWindow({...updater, skip: true});
    workspace.emit('window-added', win);
    win.title = 'Discord';
    win.emit('notify::title');
    expect(overview.hide).not.toHaveBeenCalled();
    win.skip = false;
    win.emit('notify::skip-taskbar');
    expect(overview.hide).toHaveBeenCalledTimes(1);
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
    expect(overview.hide).toHaveBeenCalledTimes(1);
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
    expect(overview.hide).not.toHaveBeenCalled();
});

test('disabling disconnects startup signals', () => {
    const splash = makeWindow({type: WindowType.SPLASHSCREEN});
    switchTo(splash);
    extension.disable();
    extension = null;
    expect(splash.handlers.size).toBe(0);
});
