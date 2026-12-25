# Super after Activities opens automatically

[GNOME Help](https://help.gnome.org/gnome-help/shell-keyboard-shortcuts.html) describes **Super** as a toggle between Activities and the desktop. **Super+A** shows applications. In [Foresight issue #16](https://github.com/pesader/gnome-shell-extension-foresight/issues/16), a user reported that pressing Super out of habit after entering an empty workspace dismissed the overview that Foresight had just opened. They wanted that press to open the app grid while preserving mouse dismissal.

[Foresight Reborn](../src/extension.js) implements that request. Once the automatic overview settles, press **Super** to show the grid. Press **Super** again once the grid settles to return to the desktop. Opening Activities manually keeps the usual toggle. The [workspace tests](../tests/workspace.test.js) simulate these paths, clicks, active search and disabling the extension.

## Why timing matters

[GNOME Shell’s overlay key handler](https://github.com/GNOME/gnome-shell/blob/main/js/ui/overviewControls.js#L424-L443) checks Sticky Keys and handles rapid presses before calling `Main.overview.toggle()`. With animations enabled, it can advance an opening transition directly. With animations disabled, it checks the interval between presses.

[The extension’s toggle override](../src/extension.js) checks for the display’s `overlay-key` signal. It delegates clicks, hot corner toggles, active search, workspace transitions, overview animations and an already visible grid to Shell. For a manual check, wait for each transition to finish so the test exercises the override.

## Comparison on GNOME Shell 51.2

Two isolated sessions ran the same branch with and without the toggle override. Both used a virtual keyboard after entering an empty workspace and waiting for Activities to settle.

| Input                                   | Native toggle                    | Current override                      |
| --------------------------------------- | -------------------------------- | ------------------------------------- |
| Tap Super, then type `f` 100 ms later   | Desktop visible, search inactive | Search active with `f` in the entry   |
| Press Escape after that sequence        | Remains on desktop               | Clears search and returns to the grid |
| Press Super+A from automatic Activities | App grid                         | App grid                              |
| Press Escape twice from the grid        | Activities, then desktop         | Activities, then desktop              |

The strongest case for the override is preserving the familiar launch sequence of tapping Super and typing. The cost is that identical overviews respond differently depending on how they opened. In a launch-first workflow, keep the override and document Escape as the one-key exit from the initial overview. Compare both versions with users trying to launch an app and dismiss Activities without prompting them about shortcuts. These checks establish behavior only. They do not measure how often people intend either action.
