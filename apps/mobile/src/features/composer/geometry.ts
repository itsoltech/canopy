export const composerGeometry = {
  input: 64,
  // The 36 dp attach button plus 10 dp padding on each side.
  toolbar: 56,
  // Thread toolbars fit the 36 dp controls and their full 48 dp touch targets.
  threadToolbar: 48,
  secondary: 36,
  environment: 48,
  padding: 20,
  border: 2,
  dockBorder: 1,
  dockPadding: 3,
};

const dockInsets = composerGeometry.border + 2 * (composerGeometry.dockBorder + composerGeometry.dockPadding);
export const composerShortcutHeight = 44;
export const compactInputHeight = 44;
export const compactThreadComposerHeight = compactInputHeight + composerGeometry.padding + dockInsets;

/** Empty expanded composer, excluding safe area, shortcuts, fade and floating status rows. */
export const threadComposerHeight =
  compactInputHeight +
  composerGeometry.threadToolbar +
  composerGeometry.environment +
  composerGeometry.padding +
  dockInsets;
