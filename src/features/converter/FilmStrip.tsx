import { filmTiles } from "./cutTiming";
import { useFilm } from "./useFilm";

export function FilmStrip({
  src,
  start,
  span,
  width,
  duration,
}: {
  src: string;
  start: number;
  span: number;
  width: number;
  duration: number;
}) {
  const strip = useFilm(src);
  const tiles = filmTiles(start, span, width, duration);
  return (
    <div ref={strip} className="cut-film" aria-hidden>
      {tiles.map((tile) => (
        <canvas
          key={tile.at}
          data-at={tile.at}
          width={160}
          height={90}
          style={{ left: tile.left + "%", width: tile.width + "%" }}
        />
      ))}
    </div>
  );
}
