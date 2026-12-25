import {expect, mock, test} from 'bun:test';

const overview = {
    visible: false,
    dash: {showAppsButton: {checked: false}},
    show: mock(),
    connectObject() {},
    disconnectObject() {},
};

mock.module('gi://Meta', () => ({
    default: {WindowType: {NORMAL: 0}, LaterType: {BEFORE_REDRAW: 1}},
}));
mock.module('gi://Gio', () => ({default: {Settings: {new: () => ({get_boolean: () => false})}}}));
mock.module('resource:///org/gnome/shell/ui/main.js', () => ({overview, wm: {}}));
mock.module('resource:///org/gnome/shell/ui/windowManager.js', () => ({}));
mock.module('resource:///org/gnome/shell/extensions/extension.js', () => ({Extension: class {}}));

const {default: Extension} =
    await import('../foresight-reborn@gabrielpalassi.github.io/extension.js');

test.each([
    ['Sign in to Steam', 0, null],
    ['Sign in to Steam', 0, 'com.valvesoftware.Steam'],
    ['Steam Library', 0, null],
    ['Launching...', 1, null],
    [null, 1, null],
])('overview calls when switching to a workspace with %s', (title, calls, appId) => {
    const steam = {
        get_title: () => title,
        get_wm_class: () => 'steam',
        get_sandboxed_app_id: () => appId,
        get_gtk_application_id: () => null,
        get_window_type: () => 0,
        is_hidden: () => false,
        is_skip_taskbar: () => false,
        connectObject() {},
        disconnectObject() {},
    };
    const workspace = {
        list_windows: () => [],
        connectObject() {},
        disconnectObject() {},
    };
    let switchWorkspace;
    global.workspace_manager = {
        get_active_workspace: () => workspace,
        connectObject(signal, callback) {
            switchWorkspace = callback;
        },
        disconnectObject() {},
    };
    let redraw;
    global.compositor = {
        get_laters: () => ({
            add(type, callback) {
                redraw = callback;
                return 1;
            },
        }),
    };
    overview.show.mockClear();
    const extension = new Extension();
    extension.enable();
    workspace.list_windows = () => (title ? [steam] : []);
    switchWorkspace();
    redraw();
    extension.disable();
    delete global.compositor;
    delete global.workspace_manager;
    expect(overview.show).toHaveBeenCalledTimes(calls);
});
