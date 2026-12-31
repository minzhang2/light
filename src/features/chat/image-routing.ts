import type { ChatKeyOption } from "./types";

type ImageTarget = { key: ChatKeyOption; model: string; imageTool?: true };

export function automaticImageTarget(
  keys: ChatKeyOption[], current: ChatKeyOption, currentModel: string, attachmentCount: number,
): ImageTarget | null {
  for (const key of [current, ...keys.filter((key) => key.id !== current.id)]) {
    const model = key.imageModels.find((id) => {
      if (!attachmentCount) return !key.editModels.includes(id);
      if (/(?:^|\/)dall-e-3$/i.test(id)) return false;
      return attachmentCount === 1 || !/(?:^|\/)dall-e-2$/i.test(id);
    });
    if (model) return { key, model };
  }

  if (current.supportsImageTool && !current.imageModels.includes(currentModel)) {
    return { key: current, model: currentModel, imageTool: true };
  }
  return null;
}
