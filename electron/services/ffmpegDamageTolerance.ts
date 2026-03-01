// FFmpeg options that let a partly broken file play through instead of aborting: decode
// around corrupt packets, fill in missing timestamps (so the video stays in sync with its
// funscript), and pad audio gaps with silence so later audio does not drift ahead.
export const DAMAGE_TOLERANT_INPUT_ARGS = [
  "-fflags",
  "+discardcorrupt+genpts",
  "-err_detect",
  "ignore_err",
] as const;

export const DAMAGE_TOLERANT_AUDIO_ARGS = ["-af", "aresample=async=1:first_pts=0"] as const;
