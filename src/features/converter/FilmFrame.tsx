import { memo, useLayoutEffect, useRef } from "react";
export const FilmFrame = memo(function FilmFrame({ frame }: { frame: HTMLCanvasElement }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    if (frame) ref.current?.getContext("2d")?.drawImage(frame, 0, 0);
  }, [frame]);
  return <canvas aria-hidden ref={ref} width={160} height={90} />;
});
