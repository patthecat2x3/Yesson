type TranslateText = (source: string) => string;

const identity: TranslateText = (source) => source;

let translateText = identity;
let commandLabels: ReadonlyMap<string, string> = new Map();

/**
 * Registers UI-language text for strings the editor draws itself. `commandLabels` maps slash
 * command ids to their displayed label, so the slash menu can also be searched by it.
 * Call without arguments to return to English.
 */
export function setEditorLocalization(
  localization: {
    translateText?: TranslateText;
    commandLabels?: ReadonlyMap<string, string>;
  } = {},
): void {
  translateText = localization.translateText ?? identity;
  commandLabels = localization.commandLabels ?? new Map();
}

export function editorText(source: string): string {
  return translateText(source);
}

export function getLocalizedCommandLabel(commandId: string): string | undefined {
  return commandLabels.get(commandId);
}
