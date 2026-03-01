type ConverterResourceLike = {
  disabled?: boolean | null;
  videoUri: string;
  funscriptUri?: string | null;
};

/**
 * The video resource the converter edits for a round: the first enabled
 * resource with a video, falling back to any resource with a video.
 * Shared by the source picker (eligibility + preview) and the editor so they
 * never disagree about which rounds can be converted.
 */
export function pickConverterVideoResource<T extends ConverterResourceLike>(
  resources: ReadonlyArray<T> | null | undefined
): T | null {
  if (!resources) return null;
  const hasVideo = (entry: T) => entry.videoUri.trim().length > 0;
  return (
    resources.find((entry) => !entry.disabled && hasVideo(entry)) ??
    resources.find((entry) => hasVideo(entry)) ??
    null
  );
}
