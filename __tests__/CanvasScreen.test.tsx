/**
 * The screen with an injected fake session and button source: the toolbar
 * and its toolMode prop, the action bar and style panel following the
 * canvas-state event, native command dispatch, and how taps and button
 * presses map onto the session.
 *
 * `react-native` is mocked by picking only the named exports the screen
 * uses off the real module: spreading the whole index would evaluate every
 * lazy native-backed getter (e.g. DevMenu), which throws outside a real app.
 * UIManager/findNodeHandle are wrapped in closures so they read the `mock*`
 * fns at call time; jest hoists this factory above those assignments.
 */
const mockDispatchViewManagerCommand = jest.fn();
const mockFindNodeHandle = jest.fn((_ref: unknown): number | null => 42);

jest.mock('react-native', () => {
  const actual = jest.requireActual('react-native');
  return {
    __esModule: true,
    View: actual.View,
    Text: actual.Text,
    TextInput: actual.TextInput,
    Image: actual.Image,
    Pressable: actual.Pressable,
    ScrollView: actual.ScrollView,
    StyleSheet: actual.StyleSheet,
    // A Nomad's window; the tour fits its card to whatever it is given (#71).
    useWindowDimensions: () => ({width: 1024, height: 1365, scale: 1.875, fontScale: 1}),
    requireNativeComponent: actual.requireNativeComponent,
    UIManager: {
      dispatchViewManagerCommand: (...args: [number, string, unknown[]]) => mockDispatchViewManagerCommand(...args),
    },
    findNodeHandle: (...args: [unknown]) => mockFindNodeHandle(...args),
  };
});

import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import type {CanvasSession} from '../src/application/canvasSession';
import CanvasScreen, {NOTICE_MS, type ButtonEventSource} from '../src/ui/CanvasScreen';
import {CanvasNativeView} from '../src/ui/nativeCanvasView';

const createFakeSession = (): jest.Mocked<CanvasSession> => ({
  open: jest.fn().mockResolvedValue(undefined),
  saveToNote: jest.fn().mockResolvedValue('inserted'),
  newCanvas: jest.fn().mockResolvedValue(undefined),
  clearCanvas: jest.fn().mockResolvedValue(undefined),
  insertImage: jest.fn().mockResolvedValue(true),
  pickNoteLink: jest.fn().mockResolvedValue({kind: 'note', target: '/storage/emulated/0/Note/plan.note', page: -1}),
  followLink: jest.fn().mockResolvedValue(true),
  canvasesHere: jest.fn().mockResolvedValue([]),
  switchTo: jest.fn().mockResolvedValue(undefined),
  deleteCanvases: jest.fn().mockResolvedValue([]),
  backTo: jest.fn(() => null),
  goBack: jest.fn().mockResolvedValue(undefined),
  exportPdf: jest.fn().mockResolvedValue('/storage/emulated/0/EXPORT/Canvas-20260914-111507.pdf'),
  close: jest.fn().mockResolvedValue(undefined),
  takeFirstOpenSinceInstall: jest.fn(() => false),
  showsTourOnOpen: jest.fn().mockResolvedValue(false),
  setShowTourOnOpen: jest.fn().mockResolvedValue(undefined),
  currentCanvasId: jest.fn(() => 'default'),
});

const createFakeButtons = (lastButtonId: number | null = null) => {
  const listeners = new Set<(buttonId: number) => void>();
  const buttons: ButtonEventSource & {press: (buttonId: number) => void; listenerCount: () => number} = {
    lastButtonId: () => lastButtonId,
    onButton: listener => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    press: buttonId => listeners.forEach(listener => listener(buttonId)),
    listenerCount: () => listeners.size,
  };
  return buttons;
};

/** The back badge's taps: [tap] is the user tapping it over the note. */
const createFakeBadgeTaps = () => {
  const listeners = new Set<() => void>();
  return {
    onTapped: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    tap: () => listeners.forEach(listener => listener()),
    listenerCount: () => listeners.size,
  };
};

const render = async (session = createFakeSession(), buttons = createFakeButtons(), badgeTaps = createFakeBadgeTaps()) => {
  let renderer: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(
      <CanvasScreen createSession={() => session} buttonEvents={buttons} backBadgeTaps={badgeTaps} />,
    );
  });
  const press = async (testID: string) => {
    await act(async () => {
      renderer.root.findByProps({testID}).props.onPress();
    });
  };
  const emitCanvasState = async (payload: unknown) => {
    await act(async () => {
      renderer.root.findByType(CanvasNativeView).props.onCanvasState({nativeEvent: payload});
    });
  };
  const emitCanvasLoaded = async (payload: unknown) => {
    await act(async () => {
      renderer.root.findByType(CanvasNativeView).props.onCanvasLoaded({nativeEvent: payload});
    });
  };
  const isPressed = (testID: string) => Boolean(renderer.root.findByProps({testID}).props.style[1]);
  const isActive = (tool: string) => isPressed(`canvas-tool-${tool}`);
  const isDisabled = (testID: string) => renderer.root.findByProps({testID}).props.disabled;
  const shows = (text: string) => renderer.root.findAllByProps({children: text}).length > 0;
  const has = (testID: string) => renderer.root.findAllByProps({testID}).length > 0;
  const labelled = (label: string) => renderer.root.findAllByProps({accessibilityLabel: label}).length > 0;
  return {renderer: renderer!, session, buttons, press, emitCanvasState, emitCanvasLoaded, isActive, isPressed, isDisabled, shows, has, labelled};
};

beforeEach(() => {
  mockDispatchViewManagerCommand.mockClear();
  mockFindNodeHandle.mockReturnValue(42);
});

test('the header shows the build version beside the title', async () => {
  const {shows} = await render();
  // Checked against package.json directly, not against src/version.ts: that file is generated from
  // package.json by buildPlugin.sh, so comparing against its own re-export would pass even if it had
  // gone stale (buildPlugin.sh skipped, or the file hand-edited) as long as the component read the
  // same, now-wrong, value.
  const packageVersion = (require('../package.json') as {version: string}).version;
  expect(shows(`v${packageVersion}`)).toBe(true);
});

describe('toolbar', () => {
  test('select is the active tool at first', async () => {
    const {isActive} = await render();
    expect(['select', 'rectangle', 'ellipse', 'line', 'arrow'].map(isActive)).toEqual([true, false, false, false, false]);
  });

  test.each(['rectangle', 'ellipse', 'line', 'arrow', 'select'])(
    'tapping %s makes it the active tool and the native toolMode',
    async tool => {
      const {renderer, press, isActive} = await render();
      await press(tool === 'select' ? 'canvas-tool-rectangle' : 'canvas-tool-select');
      await press(`canvas-tool-${tool}`);
      expect(isActive(tool)).toBe(true);
      expect(renderer.root.findByType(CanvasNativeView).props.toolMode).toBe(tool);
    },
  );
});

describe('the zoom control (#12)', () => {
  test('the pill shows the zoom the canvas reports, and a preset reaches the canvas', async () => {
    const {renderer, press, emitCanvasState} = await render();
    await emitCanvasState({zoomPercent: 250});
    expect(renderer.root.findByProps({testID: 'canvas-zoom'}).props.accessibilityLabel).toBe('Zoom, 250%');
    await press('canvas-zoom');
    await press('canvas-zoom-50');
    expect(mockDispatchViewManagerCommand).toHaveBeenCalledWith(42, 'zoomTo50', []);
  });

  // The hints sit where both panels open, so opening either has to put them away. Proved here rather
  // than only in the components, or the screen could stop passing the callback and nothing would say.
  test.each([
    ['canvas-zoom', 'the zoom presets'],
    ['style-toggle', 'the style panel'],
  ])('opening %s puts the hints away', async testID => {
    const {press, has, emitCanvasLoaded} = await render();
    await emitCanvasLoaded({hasContent: false});
    expect(has('canvas-hints')).toBe(true);
    await press(testID);
    expect(has('canvas-hints')).toBe(false);
  });
});

describe('help hints', () => {
  const CAPTIONS = [
    'Export, save to note & close',
    'Colours & styles',
    'Pick a tool & start drawing!',
    'Tap again to clear the canvas',
    'Show or hide these hints',
    'Zoom, and the way back to 100%',
  ];

  /** An empty canvas finished loading: what the canvas reports when it has nothing on it. */
  const openedEmpty = (emit: (payload: unknown) => Promise<void>) => emit({hasContent: false});

  test('show on an empty canvas, one for each control, and the help button reflects that', async () => {
    const {has, labelled, isPressed, emitCanvasLoaded} = await render();
    await openedEmpty(emitCanvasLoaded);
    expect(has('canvas-hints')).toBe(true);
    expect(CAPTIONS.map(labelled)).toEqual(CAPTIONS.map(() => true));
    expect(isPressed('canvas-help')).toBe(true);
  });

  test('a tool press dismisses them', async () => {
    const {press, has, emitCanvasLoaded} = await render();
    await openedEmpty(emitCanvasLoaded);
    await press('canvas-tool-rectangle');
    expect(has('canvas-hints')).toBe(false);
  });

  test('inserting an image dismisses them', async () => {
    const {press, has, emitCanvasLoaded} = await render();
    await openedEmpty(emitCanvasLoaded);
    await press('canvas-insert-image');
    expect(has('canvas-hints')).toBe(false);
  });

  test('a touch on the canvas, by pen or finger, dismisses them', async () => {
    const {renderer, has, emitCanvasLoaded} = await render();
    await openedEmpty(emitCanvasLoaded);
    await act(async () => {
      renderer.root.findByType(CanvasNativeView).props.onCanvasTouch({nativeEvent: {}});
    });
    expect(has('canvas-hints')).toBe(false);
  });

  test('the help button toggles them back on, and off again', async () => {
    const {press, has, isPressed, emitCanvasLoaded} = await render();
    await openedEmpty(emitCanvasLoaded);
    await press('canvas-tool-rectangle');
    expect(has('canvas-hints')).toBe(false);
    await press('canvas-help');
    expect(has('canvas-hints')).toBe(true);
    expect(isPressed('canvas-help')).toBe(true);
    await press('canvas-help');
    expect(has('canvas-hints')).toBe(false);
    expect(isPressed('canvas-help')).toBe(false);
  });

  test('a canvas with work on it opens without them, so they never cover the drawing', async () => {
    const {has, emitCanvasLoaded} = await render();
    await emitCanvasLoaded({hasContent: true});
    expect(has('canvas-hints')).toBe(false);
  });

  test('a canvas cleared since is empty when it opens again, so they come back', async () => {
    const {has, buttons, emitCanvasLoaded} = await render();
    await emitCanvasLoaded({hasContent: true});
    expect(has('canvas-hints')).toBe(false);
    // Reopened after a Clear canvas: nothing on it, so the hints have the room again.
    await act(async () => buttons.press(500));
    await openedEmpty(emitCanvasLoaded);
    expect(has('canvas-hints')).toBe(true);
  });

  test('a state that arrives without a load behind it leaves them as they are', async () => {
    const {has, emitCanvasState, emitCanvasLoaded} = await render();
    await openedEmpty(emitCanvasLoaded);
    expect(has('canvas-hints')).toBe(true);
    // A selection changing is not an open; drawing is what puts them away.
    await emitCanvasState({hasSelection: true, hasContent: true});
    expect(has('canvas-hints')).toBe(true);
  });

  test('the last canvas, said again as the view re-attaches, does not keep them from an empty one opening', async () => {
    const {has, buttons, emitCanvasState, emitCanvasLoaded} = await render();
    await emitCanvasLoaded({hasContent: true});
    // Another note's first open: the view first repeats the canvas it held, then loads this note's empty one.
    await act(async () => buttons.press(500));
    await emitCanvasState({hasContent: true});
    await openedEmpty(emitCanvasLoaded);
    expect(has('canvas-hints')).toBe(true);
  });
});

describe('action bar', () => {
  const ACTIONS = ['canvas-undo', 'canvas-redo', 'canvas-delete', 'canvas-duplicate'];

  test('its actions stay disabled until the canvas reports they apply', async () => {
    const {emitCanvasState, isDisabled} = await render();
    expect(ACTIONS.map(isDisabled)).toEqual([true, true, true, true]);
    await emitCanvasState({canUndo: true, canRedo: false, hasSelection: true});
    expect(ACTIONS.map(isDisabled)).toEqual([false, true, false, false]);
  });

  test.each([
    ['canvas-undo', 'undo'],
    ['canvas-redo', 'redo'],
    ['canvas-delete', 'deleteSelected'],
    ['canvas-duplicate', 'duplicateSelected'],
  ])('%s dispatches %s to the mounted canvas view', async (testID, command) => {
    const {press, emitCanvasState} = await render();
    await emitCanvasState({canUndo: true, canRedo: true, hasSelection: true});
    await press(testID);
    expect(mockDispatchViewManagerCommand).toHaveBeenCalledWith(42, command, []);
  });

  test('the more menu dispatches its choice', async () => {
    const {press} = await render();
    await press('canvas-more');
    await press('canvas-menu-zoomToFit');
    expect(mockDispatchViewManagerCommand).toHaveBeenCalledWith(42, 'zoomToFit', []);
  });

  test('commands are skipped while the native view has no handle', async () => {
    mockFindNodeHandle.mockReturnValue(null);
    const {press} = await render();
    await press('canvas-more');
    await press('canvas-menu-zoomTo100');
    expect(mockDispatchViewManagerCommand).not.toHaveBeenCalled();
  });
});

describe('style panel', () => {
  test('shows the style the canvas reports', async () => {
    const {renderer, press, emitCanvasState, shows} = await render();
    await press('style-toggle');
    await emitCanvasState({style: {color: 'red', opacity: 0.5, fill: 'semi', dash: 'dotted', size: 'xl'}});
    const redSwatch = renderer.root.find(node => node.props.testID === 'style-color-red' && typeof node.type === 'string');
    expect(redSwatch.props.accessibilityState.selected).toBe(true);
    expect(shows('Red')).toBe(true);
  });

  test('a change goes to the canvas as setStyle', async () => {
    const {press} = await render();
    await press('style-toggle');
    await press('style-size-l');
    expect(mockDispatchViewManagerCommand).toHaveBeenCalledWith(42, 'setStyle', ['size', 'l']);
  });

  test('swatches fall back to true colour when the canvas exports no e-ink grays', async () => {
    const {renderer, press} = await render();
    await press('style-toggle');
    expect(JSON.stringify(renderer.toJSON())).toContain('#e03131');
  });
});

describe('session', () => {
  test('opens with the press that launched the plugin', async () => {
    const {session} = await render(createFakeSession(), createFakeButtons(501));
    expect(session.open).toHaveBeenCalledWith(501);
  });

  test('opens again on every later press, and stops listening once unmounted', async () => {
    const {renderer, session, buttons} = await render();
    await act(async () => buttons.press(500));
    expect(session.open).toHaveBeenLastCalledWith(500);
    await act(async () => renderer.unmount());
    expect(buttons.listenerCount()).toBe(0);
  });

  test('is created once per mount, not on every render', async () => {
    const createSession = jest.fn(createFakeSession);
    const buttons = createFakeButtons();
    let renderer: ReactTestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = ReactTestRenderer.create(
        <CanvasScreen createSession={createSession} buttonEvents={buttons} backBadgeTaps={createFakeBadgeTaps()} />,
      );
    });
    await act(async () => {
      renderer.update(
        <CanvasScreen createSession={createSession} buttonEvents={buttons} backBadgeTaps={createFakeBadgeTaps()} />,
      );
    });
    expect(createSession).toHaveBeenCalledTimes(1);
  });

  test('Save to Note confirms an inserted thumbnail, and the notice then clears', async () => {
    jest.useFakeTimers();
    try {
      const {press, shows, emitCanvasState} = await render();
      await emitCanvasState({hasContent: true});
      await press('canvas-save-to-note');
      expect(shows('Added to note: place it on the page before anything else')).toBe(true);
      await act(async () => {
        jest.advanceTimersByTime(NOTICE_MS);
      });
      expect(shows('Added to note: place it on the page before anything else')).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });

  // #68: a save that did not happen used to say nothing, which looks exactly like one that worked
  // and put the thumbnail somewhere off screen. The canvas is then what the user goes on drawing on
  // believing it is in the note.
  test('Save to Note says so when no thumbnail was inserted, and the notice then clears', async () => {
    jest.useFakeTimers();
    try {
      const session = createFakeSession();
      session.saveToNote.mockResolvedValue(null);
      const {press, shows, emitCanvasState} = await render(session);
      await emitCanvasState({hasContent: true});
      await press('canvas-save-to-note');
      expect(session.saveToNote).toHaveBeenCalledTimes(1);
      expect(shows('Could not add this to the note; nothing was changed')).toBe(true);
      expect(shows('Added to note: place it on the page before anything else')).toBe(false);
      // And it goes again, as every other notice does. One that stays reads as the state of things
      // rather than as what just happened, so the next save would look as though it failed too.
      await act(async () => {
        jest.advanceTimersByTime(NOTICE_MS);
      });
      expect(shows('Could not add this to the note; nothing was changed')).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });

  // #68: the second tap of a double tap resolves at once while the first save is still running and
  // about to work. Telling the user it failed would be telling them something untrue, and it is the
  // message they would be looking at while it succeeded.
  test('Save to Note says nothing for a tap ignored while one is already running', async () => {
    const session = createFakeSession();
    session.saveToNote.mockResolvedValue('ignored');
    const {press, shows, emitCanvasState} = await render(session);
    await emitCanvasState({hasContent: true});
    await press('canvas-save-to-note');
    expect(shows('Could not add this to the note; nothing was changed')).toBe(false);
    expect(shows('Added to note: place it on the page before anything else')).toBe(false);
  });

  // #71: the tour comes up on its own the first time Canvas is opened after an install, and not
  // again, because a tour that greets you every time is one you learn to dismiss without reading.
  test('the tour comes up on a first open after an install, and not otherwise', async () => {
    const first = createFakeSession();
    first.takeFirstOpenSinceInstall.mockReturnValue(true);
    const shown = await render(first);
    expect(shown.has('tour')).toBe(true);

    const later = createFakeSession();
    later.takeFirstOpenSinceInstall.mockReturnValue(false);
    const quiet = await render(later);
    expect(quiet.has('tour')).toBe(false);
  });

  // #71: asked for, so it comes up every time rather than only on the first open after an install.
  test('the tour comes up on every open once it has been asked for', async () => {
    const session = createFakeSession();
    session.takeFirstOpenSinceInstall.mockReturnValue(false);
    session.showsTourOnOpen.mockResolvedValue(true);
    const {has} = await render(session);
    expect(has('tour')).toBe(true);
  });

  // #71: reachable again afterwards, because the first open is the one time someone is least able to
  // take any of it in.
  test('Take the tour opens it again from the menu', async () => {
    const session = createFakeSession();
    session.takeFirstOpenSinceInstall.mockReturnValue(false);
    const {has, press} = await render(session);
    expect(has('tour')).toBe(false);
    await press('canvas-more');
    await press('canvas-menu-showTour');
    expect(has('tour')).toBe(true);
  });

  test('Skip closes it, and it stays closed', async () => {
    const session = createFakeSession();
    session.takeFirstOpenSinceInstall.mockReturnValue(true);
    const {has, press} = await render(session);
    expect(has('tour')).toBe(true);
    await press('tour-skip');
    expect(has('tour')).toBe(false);
  });

  // #71: the box is the whole of how someone asks for the tour every time, so what it says has to
  // reach the session. Ticked and forgotten, it is a control that does nothing.
  test('asking for the tour every time is remembered, and the box shows what was remembered', async () => {
    const session = createFakeSession();
    session.takeFirstOpenSinceInstall.mockReturnValue(true);
    const {press, renderer} = await render(session);
    const box = () => renderer.root.findByProps({testID: 'tour-every-time'}).props.accessibilityState.checked;
    expect(box()).toBe(false);
    await press('tour-every-time');
    expect(session.setShowTourOnOpen).toHaveBeenCalledWith(true);
    expect(box()).toBe(true);
  });

  test('a tour already asked for comes up with its box already ticked', async () => {
    const session = createFakeSession();
    session.takeFirstOpenSinceInstall.mockReturnValue(false);
    session.showsTourOnOpen.mockResolvedValue(true);
    const {renderer} = await render(session);
    expect(renderer.root.findByProps({testID: 'tour-every-time'}).props.accessibilityState.checked).toBe(true);
  });

  // #71: the tour dims the canvas and closes on a tap outside its card. A toolbar or style panel
  // drawn after it sits crisp over the faded canvas and still takes those taps.
  test('the tour covers the toolbar and the style panel rather than the other way round', async () => {
    const session = createFakeSession();
    session.takeFirstOpenSinceInstall.mockReturnValue(true);
    const {renderer} = await render(session);
    const drawn = JSON.stringify(renderer.toJSON());
    // Both have to be on screen for the order between them to mean anything.
    for (const under of ['canvas-tool-draw', 'style-toggle']) {
      expect(drawn).toContain(`"${under}"`);
      expect(drawn.indexOf('"tour"')).toBeGreaterThan(drawn.indexOf(`"${under}"`));
    }
  });

  // A first open after an install has an empty canvas, which is when the hints put themselves up, and
  // is also the one time the tour comes up on its own. Both at once is two sets of arrows over one
  // screen, and half of them under the tour's scrim.
  test('the hints go away as the tour comes up', async () => {
    const session = createFakeSession();
    session.takeFirstOpenSinceInstall.mockReturnValue(true);
    const {has, press, emitCanvasLoaded} = await render(session);
    // The canvas finishes loading after the tour is already up, and an empty one is what puts the
    // hints there, so this is the order the device actually does it in.
    await emitCanvasLoaded({hasContent: false});
    expect(has('tour')).toBe(true);
    expect(has('canvas-hints')).toBe(false);

    // And they are waiting once it is closed, which is where the tour should leave someone.
    await press('tour-skip');
    expect(has('canvas-hints')).toBe(true);
  });

  // #71: the every-time flag lives in the canvas folder so it outlives an install, which is the very
  // case where a fresh install is also being recorded. Answering on the flag alone leaves the other
  // answer saved up, and it is spent on the next open: the tour comes back right after being
  // turned off, which reads as the switch not having worked.
  test('turning the tour off after an update does not bring it back on the next open', async () => {
    const session = createFakeSession();
    session.takeFirstOpenSinceInstall.mockReturnValueOnce(true).mockReturnValue(false);
    session.showsTourOnOpen.mockResolvedValue(true);
    const buttons = createFakeButtons();
    const {has, press} = await render(session, buttons);
    expect(has('tour')).toBe(true);

    await press('tour-every-time');
    session.showsTourOnOpen.mockResolvedValue(false);
    await press('tour-skip');

    await act(async () => buttons.press(500));
    expect(has('tour')).toBe(false);
  });

  test('Close goes to the session', async () => {
    const {session, press} = await render();
    await press('canvas-close');
    expect(session.close).toHaveBeenCalledTimes(1);
  });
});

describe('text editing', () => {
  const request = {elementId: 't', cellIndex: -1, text: 'hi', left: 1, top: 2, width: 300, height: 40, fontSize: 24, isNote: false};
  const isEditorOpen = (renderer: ReactTestRenderer.ReactTestRenderer) =>
    renderer.root.findAllByProps({testID: 'text-editor-input'}).length > 0;

  test('the editor opens where the canvas asks, and Done sends the text back and closes it', async () => {
    const {renderer, press} = await render();
    await act(async () => {
      renderer.root.findByType(CanvasNativeView).props.onEditText({nativeEvent: request});
    });
    expect(isEditorOpen(renderer)).toBe(true);
    await act(async () => {
      renderer.root.findByProps({testID: 'text-editor-input'}).props.onChangeText('hello');
    });
    await press('text-editor-done');
    expect(mockDispatchViewManagerCommand).toHaveBeenCalledWith(42, 'setText', ['hello']);
    expect(isEditorOpen(renderer)).toBe(false);
  });

  test('an edit event that cannot place an editor opens nothing', async () => {
    const {renderer} = await render();
    await act(async () => {
      renderer.root.findByType(CanvasNativeView).props.onEditText({nativeEvent: {elementId: ''}});
    });
    expect(isEditorOpen(renderer)).toBe(false);
  });
});

test('New canvas in the ⋮ menu asks the session for one', async () => {
  const {session, press} = await render();
  await press('canvas-more');
  await press('canvas-menu-newCanvas');
  expect(session.newCanvas).toHaveBeenCalledTimes(1);
});

describe('clear canvas', () => {
  const openEraserOptions = async (press: (testID: string) => Promise<void>) => {
    await press('canvas-tool-eraser');
    await press('canvas-tool-eraser');
  };

  test('the eraser opens its options only once it is the tool', async () => {
    const {press, has, emitCanvasState} = await render();
    await emitCanvasState({hasContent: true});
    await press('canvas-tool-eraser');
    expect(has('canvas-eraser-clear')).toBe(false);
    await press('canvas-tool-eraser');
    expect(has('canvas-eraser-clear')).toBe(true);
    await press('canvas-tool-eraser');
    expect(has('canvas-eraser-clear')).toBe(false);
  });

  test('picking another tool closes the options', async () => {
    const {press, has, emitCanvasState} = await render();
    await emitCanvasState({hasContent: true});
    await openEraserOptions(press);
    await press('canvas-tool-draw');
    expect(has('canvas-eraser-clear')).toBe(false);
  });

  test("the eraser's Clear canvas applies only to a canvas with something on it", async () => {
    const {press, isDisabled, emitCanvasState} = await render();
    await openEraserOptions(press);
    expect(isDisabled('canvas-eraser-clear')).toBe(true);
    await emitCanvasState({hasContent: true});
    expect(isDisabled('canvas-eraser-clear')).toBe(false);
  });

  test.each([
    ['the eraser', async (press: (testID: string) => Promise<void>) => openEraserOptions(press).then(() => press('canvas-eraser-clear'))],
    [
      'the ⋮ menu',
      async (press: (testID: string) => Promise<void>) => press('canvas-more').then(() => press('canvas-menu-clearCanvas')),
    ],
  ])('%s asks before clearing, and cancelling sends nothing', async (_name, open) => {
    const {session, press, has, emitCanvasState} = await render();
    await emitCanvasState({hasContent: true});
    await open(press);
    expect(has('canvas-clear-confirm')).toBe(true);
    expect(session.clearCanvas).not.toHaveBeenCalled();
    await press('canvas-clear-confirm-cancel');
    expect(has('canvas-clear-confirm')).toBe(false);
    expect(session.clearCanvas).not.toHaveBeenCalled();
  });

  // #44: clearing starts a fresh sheet through the session, so the canvas a note points at is never emptied.
  test('confirming asks the session for a fresh sheet and closes the question', async () => {
    const {session, press, has, emitCanvasState} = await render();
    await emitCanvasState({hasContent: true});
    await openEraserOptions(press);
    await press('canvas-eraser-clear');
    await press('canvas-clear-confirm-action');
    expect(session.clearCanvas).toHaveBeenCalledTimes(1);
    expect(has('canvas-clear-confirm')).toBe(false);
  });
});

describe('links', () => {
  test('Link to note stores what the picker named, on whatever is selected', async () => {
    const {session, press, shows, emitCanvasState} = await render();
    await emitCanvasState({hasSelection: true, hasContent: true});
    await press('canvas-link');
    expect(session.pickNoteLink).toHaveBeenCalledTimes(1);
    expect(mockDispatchViewManagerCommand).toHaveBeenCalledWith(42, 'linkSelected', [
      'note',
      '/storage/emulated/0/Note/plan.note',
      '-1',
    ]);
    expect(shows('Linked to the note')).toBe(true);
  });

  test('a cancelled picker links nothing', async () => {
    const session = createFakeSession();
    session.pickNoteLink.mockResolvedValue(null);
    const {press, shows, emitCanvasState} = await render(session);
    await emitCanvasState({hasSelection: true, hasContent: true});
    await press('canvas-link');
    expect(mockDispatchViewManagerCommand).not.toHaveBeenCalledWith(42, 'linkSelected', expect.anything());
    expect(shows('Linked to the note')).toBe(false);
  });

  test('a tap on a glyph follows the link the canvas reports', async () => {
    const {session, renderer} = await render();
    await act(async () => {
      renderer.root
        .findByType(CanvasNativeView)
        .props.onFollowLink({nativeEvent: {kind: 'note', target: '/n.note', page: 2}});
    });
    expect(session.followLink).toHaveBeenCalledWith({kind: 'note', target: '/n.note', page: 2});
  });

  // #2: a canvas link leaves Canvas on screen, so nothing else re-reads the trail. Without the screen
  // doing it here, the header offers no way back from a link it has just followed.
  test('following a canvas link offers the way back straight away', async () => {
    const session = createFakeSession();
    session.followLink.mockResolvedValue(true);
    session.backTo.mockReturnValue(null);
    const {renderer, has, labelled} = await render(session);
    expect(has('canvas-back')).toBe(false);

    // Following it is what puts the step on the trail.
    session.backTo.mockReturnValue({notePath: '/note.note', page: 0, kind: 'canvas' as const, canvasId: 'c-from'});
    await act(async () => {
      renderer.root.findByType(CanvasNativeView).props.onFollowLink({nativeEvent: {kind: 'canvas', target: 'c-to', page: -1}});
    });
    expect(has('canvas-back')).toBe(true);
    expect(labelled('Back to canvas')).toBe(true);
  });

  // The two failures read differently, because one canvas is gone and the other note would not open.
  test('a canvas link whose canvas has gone says so, not that a note would not open', async () => {
    const session = createFakeSession();
    session.followLink.mockResolvedValue(false);
    const {renderer, shows} = await render(session);
    await act(async () => {
      renderer.root.findByType(CanvasNativeView).props.onFollowLink({nativeEvent: {kind: 'canvas', target: 'c-gone', page: -1}});
    });
    expect(shows('That canvas is no longer here')).toBe(true);
    expect(shows('Could not open that note')).toBe(false);
  });

  test('a link that will not open says so, and one the bridge cannot read is ignored', async () => {
    const session = createFakeSession();
    session.followLink.mockResolvedValue(false);
    const {renderer, shows} = await render(session);
    const follow = (payload: unknown) =>
      act(async () => {
        renderer.root.findByType(CanvasNativeView).props.onFollowLink({nativeEvent: payload});
      });
    await follow({kind: 'note', target: '/n.note', page: -1});
    expect(shows('Could not open that note')).toBe(true);
    await follow({kind: 'canvas', target: ''});
    expect(session.followLink).toHaveBeenCalledTimes(1);
  });
});

describe("a note's canvases (#30)", () => {
  const MADE = new Date(2026, 8, 19, 13, 1).getTime();
  const canvasId = `c-${MADE.toString(36)}-abcd`;
  const CANVASES = [
    {canvasId: 'c-shown', madeAt: null, thumbnail: '/t/c-shown.png', isShown: true},
    {canvasId, madeAt: MADE, thumbnail: `/t/${canvasId}.png`, isShown: false},
  ];

  test('the ⋮ menu lists them, and a tap on one shows it', async () => {
    const session = createFakeSession();
    session.canvasesHere.mockResolvedValue(CANVASES);
    const {press, has, labelled} = await render(session);
    await press('canvas-more');
    await press('canvas-menu-noteCanvases');
    expect(labelled('Canvas made 19 Sep 2026, 13:01')).toBe(true);
    expect(labelled('Canvas made Not saved to the note yet, shown')).toBe(true);
    await press(`canvas-list-${canvasId}`);
    expect(session.switchTo).toHaveBeenCalledWith(canvasId);
    expect(has('canvas-list')).toBe(false);
  });

  // #2: the same list, picked from to link the selection rather than to switch to one.
  test('Link to canvas lists the others and puts the link on the selection', async () => {
    const session = createFakeSession();
    session.canvasesHere.mockResolvedValue(CANVASES);
    const {press, has, labelled, shows} = await render(session);
    await press('canvas-link-canvas');
    // The canvas shown is not offered: an element linking to the canvas it sits on goes nowhere.
    expect(labelled('Canvas made 19 Sep 2026, 13:01')).toBe(true);
    expect(labelled('Canvas made Not saved to the note yet, shown')).toBe(false);

    await press(`canvas-list-${canvasId}`);
    expect(mockDispatchViewManagerCommand).toHaveBeenCalledWith(42, 'linkSelected', ['canvas', canvasId, '-1']);
    // The only sign the link landed: the picker closes and nothing else on screen changes.
    expect(shows('Linked to the canvas')).toBe(true);
    // Linking is not switching: the canvas shown does not change.
    expect(session.switchTo).not.toHaveBeenCalled();
    expect(has('canvas-list')).toBe(false);
  });

  test('a note with no other canvas says so rather than showing an empty list', async () => {
    const session = createFakeSession();
    session.canvasesHere.mockResolvedValue([CANVASES[0]]);
    const {press, has, shows} = await render(session);
    await press('canvas-link-canvas');
    expect(has('canvas-list')).toBe(false);
    expect(shows('This note has no other canvas to link to')).toBe(true);
  });

  test('Done closes the list without switching', async () => {
    const session = createFakeSession();
    const {press, has} = await render(session);
    await press('canvas-more');
    await press('canvas-menu-noteCanvases');
    await press('canvas-list-close');
    expect(has('canvas-list')).toBe(false);
    expect(session.switchTo).not.toHaveBeenCalled();
  });

  describe('selecting and deleting canvases (#74)', () => {
    const MADE2 = new Date(2026, 8, 20, 9, 0).getTime();
    const canvasId2 = `c-${MADE2.toString(36)}-wxyz`;
    const THREE_CANVASES = [
      ...CANVASES,
      {canvasId: canvasId2, madeAt: MADE2, thumbnail: `/t/${canvasId2}.png`, isShown: false},
    ];

    const openList = async (session = createFakeSession()) => {
      session.canvasesHere.mockResolvedValue(THREE_CANVASES);
      const rendered = await render(session);
      await rendered.press('canvas-more');
      await rendered.press('canvas-menu-noteCanvases');
      return rendered;
    };

    test('Select is offered for switching canvases, never for linking to one', async () => {
      const switching = await openList();
      expect(switching.has('canvas-list-select')).toBe(true);

      const linkSession = createFakeSession();
      linkSession.canvasesHere.mockResolvedValue(THREE_CANVASES);
      const linking = await render(linkSession);
      await linking.press('canvas-link-canvas');
      expect(linking.has('canvas-list-select')).toBe(false);
    });

    test('entering select mode offers Select all and Cancel, and Cancel leaves it', async () => {
      const {press, has} = await openList();
      await press('canvas-list-select');
      expect(has('canvas-list-select-all')).toBe(true);
      expect(has('canvas-list-delete')).toBe(true);
      await press('canvas-list-cancel-select');
      expect(has('canvas-list-select-all')).toBe(false);
      expect(has('canvas-list-select')).toBe(true);
    });

    test('Delete stays disabled until something is checked, and a tap checks it, and a second tap unchecks it', async () => {
      const {press, renderer, isDisabled} = await openList();
      await press('canvas-list-select');
      expect(isDisabled('canvas-list-delete')).toBe(true);
      await press(`canvas-list-${canvasId}`);
      expect(isDisabled('canvas-list-delete')).toBe(false);
      expect(renderer.root.findByProps({testID: `canvas-list-${canvasId}`}).props.accessibilityState.selected).toBe(true);
      await press(`canvas-list-${canvasId}`);
      expect(isDisabled('canvas-list-delete')).toBe(true);
      expect(renderer.root.findByProps({testID: `canvas-list-${canvasId}`}).props.accessibilityState.selected).toBe(false);
    });

    // The view has nothing to put in its place once the canvas it is showing is gone (#74).
    test('the canvas shown cannot be checked', async () => {
      const {press, renderer} = await openList();
      await press('canvas-list-select');
      await press('canvas-list-c-shown');
      expect(renderer.root.findByProps({testID: 'canvas-list-c-shown'}).props.accessibilityState.selected).toBe(false);
      expect(renderer.root.findByProps({testID: 'canvas-list-c-shown'}).props.disabled).toBe(true);
    });

    test('Select all checks every canvas but the one shown, and again unchecks them', async () => {
      const {press, renderer} = await openList();
      await press('canvas-list-select');
      await press('canvas-list-select-all');
      expect(renderer.root.findByProps({testID: `canvas-list-${canvasId}`}).props.accessibilityState.selected).toBe(true);
      expect(renderer.root.findByProps({testID: `canvas-list-${canvasId2}`}).props.accessibilityState.selected).toBe(true);
      // Select all never reaches the one shown: there is nothing to put in its place once it is gone.
      expect(renderer.root.findByProps({testID: 'canvas-list-c-shown'}).props.accessibilityState.selected).toBe(false);
      await press('canvas-list-select-all');
      expect(renderer.root.findByProps({testID: `canvas-list-${canvasId}`}).props.accessibilityState.selected).toBe(false);
    });

    test('Delete asks before anything is deleted, and cancelling sends nothing', async () => {
      const {session, press, has} = await openList();
      await press('canvas-list-select');
      await press(`canvas-list-${canvasId}`);
      await press('canvas-list-delete');
      expect(has('canvas-list-delete-confirm')).toBe(true);
      expect(session.deleteCanvases).not.toHaveBeenCalled();
      await press('canvas-list-delete-confirm-cancel');
      expect(has('canvas-list-delete-confirm')).toBe(false);
      expect(session.deleteCanvases).not.toHaveBeenCalled();
      // Still there to pick, since nothing was deleted.
      expect(has(`canvas-list-${canvasId}`)).toBe(true);
    });

    test('confirming deletes what was checked, says how many, and takes them off the list', async () => {
      const session = createFakeSession();
      session.deleteCanvases.mockResolvedValue([canvasId]);
      const {press, has, shows} = await openList(session);
      await press('canvas-list-select');
      await press(`canvas-list-${canvasId}`);
      await press('canvas-list-delete');
      await press('canvas-list-delete-confirm-action');
      expect(session.deleteCanvases).toHaveBeenCalledWith([canvasId]);
      expect(shows('Deleted 1 canvas')).toBe(true);
      expect(has('canvas-list-delete-confirm')).toBe(false);
      // Taken off the list without closing it, and back to the normal, non-selecting header.
      expect(has(`canvas-list-${canvasId}`)).toBe(false);
      expect(has('canvas-list')).toBe(true);
      expect(has('canvas-list-select-all')).toBe(false);
    });

    test('deleting more than one says so in the plural', async () => {
      const session = createFakeSession();
      session.deleteCanvases.mockResolvedValue([canvasId, canvasId2]);
      const {press, shows} = await openList(session);
      await press('canvas-list-select');
      await press('canvas-list-select-all');
      await press('canvas-list-delete');
      await press('canvas-list-delete-confirm-action');
      expect(shows('Deleted 2 canvases')).toBe(true);
    });

    // The delete runs through the session before the list updates, and closing the list in that gap
    // is a real race on a slow device: the confirm dialog is already gone by then, so Done is tappable.
    test('closing the list while a delete is still running leaves it closed', async () => {
      const session = createFakeSession();
      let resolveDelete: (ids: readonly string[]) => void = () => {};
      session.deleteCanvases.mockImplementation(() => new Promise<readonly string[]>(resolve => (resolveDelete = resolve)));
      const {press, has} = await openList(session);
      await press('canvas-list-select');
      await press(`canvas-list-${canvasId}`);
      await press('canvas-list-delete');
      await press('canvas-list-delete-confirm-action');
      await press('canvas-list-close');
      expect(has('canvas-list')).toBe(false);
      await act(async () => resolveDelete([canvasId]));
      expect(has('canvas-list')).toBe(false);
    });

    // Asked for only the canvas shown, the session deletes nothing (#74); this says so rather than
    // claiming a delete that did not happen.
    test('says nothing was deleted when the session deletes nothing', async () => {
      const session = createFakeSession();
      session.deleteCanvases.mockResolvedValue([]);
      const {press, shows} = await openList(session);
      await press('canvas-list-select');
      await press(`canvas-list-${canvasId}`);
      await press('canvas-list-delete');
      await press('canvas-list-delete-confirm-action');
      expect(shows('Nothing was deleted')).toBe(true);
    });
  });

});

describe('the way back along followed links', () => {
  const STEP = {notePath: '/storage/emulated/0/Note/Work/presenting.note', page: 3, kind: 'note' as const, canvasId: 'c-1', to: '/n.note'};

  test("a tap on the note's badge steps back through the session, and unmounting stops listening", async () => {
    const session = createFakeSession();
    const badgeTaps = createFakeBadgeTaps();
    const {renderer} = await render(session, createFakeButtons(), badgeTaps);
    await act(async () => badgeTaps.tap());
    expect(session.goBack).toHaveBeenCalledTimes(1);
    await act(async () => renderer.unmount());
    expect(badgeTaps.listenerCount()).toBe(0);
  });

  test('with a step to take, the header offers it by the note it goes to, and a tap takes it', async () => {
    const session = createFakeSession();
    session.backTo.mockReturnValue(STEP);
    const {press, has, labelled} = await render(session);
    expect(labelled('Back to presenting')).toBe(true);
    session.backTo.mockReturnValue(null);
    await press('canvas-back');
    expect(session.goBack).toHaveBeenCalledTimes(1);
    expect(has('canvas-back')).toBe(false);
  });

  test('New canvas lets the way back go', async () => {
    const session = createFakeSession();
    session.backTo.mockReturnValue(STEP);
    const {press, has} = await render(session);
    session.backTo.mockReturnValue(null);
    await press('canvas-more');
    await press('canvas-menu-newCanvas');
    expect(session.newCanvas).toHaveBeenCalled();
    expect(has('canvas-back')).toBe(false);
  });
});

describe('Export to PDF', () => {
  test('exports through the session and says where the PDF went', async () => {
    const {session, press, shows, emitCanvasState} = await render();
    await emitCanvasState({hasContent: true});
    await press('canvas-export-pdf');
    expect(session.exportPdf).toHaveBeenCalledTimes(1);
    expect(shows('Saved to EXPORT/Canvas-20260914-111507.pdf')).toBe(true);
  });

  test('says so when nothing was exported', async () => {
    const session = createFakeSession();
    session.exportPdf.mockResolvedValue(null);
    const {press, shows, emitCanvasState} = await render(session);
    await emitCanvasState({hasContent: true});
    await press('canvas-export-pdf');
    expect(shows('Could not export the PDF')).toBe(true);
  });

  test('Export to PDF and Save to Note apply only to a canvas with something on it', async () => {
    const {emitCanvasState, isDisabled} = await render();
    expect([isDisabled('canvas-export-pdf'), isDisabled('canvas-save-to-note')]).toEqual([true, true]);
    // Close is never disabled: a blank canvas still has to be closable.
    expect(isDisabled('canvas-close')).toBeFalsy();
    await emitCanvasState({hasContent: true});
    expect([isDisabled('canvas-export-pdf'), isDisabled('canvas-save-to-note')]).toEqual([false, false]);
  });
});

describe('image', () => {
  test('the image button asks the session for one, and select becomes the tool that moves it', async () => {
    const {session, press, isActive} = await render();
    await press('canvas-tool-rectangle');
    await press('canvas-insert-image');
    expect(session.insertImage).toHaveBeenCalledTimes(1);
    expect(isActive('select')).toBe(true);
  });

  test('a cancelled pick leaves the tool as it was', async () => {
    const session = createFakeSession();
    session.insertImage.mockResolvedValue(false);
    const {press, isActive} = await render(session);
    await press('canvas-tool-rectangle');
    await press('canvas-insert-image');
    expect(isActive('rectangle')).toBe(true);
  });

  test('with an image selected, the style panel offers no outline', async () => {
    const {renderer, press, emitCanvasState} = await render();
    await emitCanvasState({hasSelection: true, selectedType: 'image', style: {dash: 'none'}});
    await press('style-toggle');
    expect(renderer.root.findAllByProps({testID: 'style-dash-none'}).length).toBeGreaterThan(0);
  });
});
