import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { mapHeight, mapWidth } from '#helpers/world-map';

const maxZoom = 1.5;
const step = 0.25;
type Viewport = { zoom: number; x: number; y: number };
const initial: Viewport = { zoom: 1, x: 0, y: 0 };

function bounded(zoom: number, x: number, y: number): Viewport {
  return {
    zoom,
    x: Math.max(0, Math.min(mapWidth * (1 - 1 / zoom), x)),
    y: Math.max(0, Math.min(mapHeight * (1 - 1 / zoom), y)),
  };
}

export function useMapViewport() {
  const [view, setView] = useState(initial);
  const [panning, setPanning] = useState(false);
  const drag = useRef<{ id: number; x: number; y: number; view: Viewport; moved: boolean } | null>(
    null,
  );
  const suppressClick = useRef(false);
  function zoomBy(delta: number) {
    setView((previous) => {
      const zoom = Math.max(1, Math.min(maxZoom, previous.zoom + delta));
      return bounded(
        zoom,
        previous.x + mapWidth / previous.zoom / 2 - mapWidth / zoom / 2,
        previous.y + mapHeight / previous.zoom / 2 - mapHeight / zoom / 2,
      );
    });
  }
  function down(event: PointerEvent<SVGSVGElement>) {
    suppressClick.current = false;
    if (view.zoom <= 1 || event.button !== 0) return;
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, view, moved: false };
  }
  function move(event: PointerEvent<SVGSVGElement>) {
    const start = drag.current;
    if (!start || start.id !== event.pointerId) return;
    const dx = event.clientX - start.x,
      dy = event.clientY - start.y;
    if (!start.moved && Math.hypot(dx, dy) < 4) return;
    start.moved = true;
    setPanning(true);
    suppressClick.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    const matrix = event.currentTarget.getScreenCTM();
    if (matrix)
      setView(bounded(start.view.zoom, start.view.x - dx / matrix.a, start.view.y - dy / matrix.d));
  }
  function up(event: PointerEvent<SVGSVGElement>) {
    if (drag.current?.id === event.pointerId) {
      drag.current = null;
      setPanning(false);
    }
  }
  function key(event: KeyboardEvent<SVGSVGElement>) {
    if (event.target !== event.currentTarget || view.zoom <= 1) return;
    const offsets: Record<string, [number, number]> = {
      ArrowLeft: [-40, 0],
      ArrowRight: [40, 0],
      ArrowUp: [0, -40],
      ArrowDown: [0, 40],
    };
    const offset = offsets[event.key];
    if (offset) {
      event.preventDefault();
      setView((current) => bounded(current.zoom, current.x + offset[0], current.y + offset[1]));
    }
  }
  function consumeClick() {
    const suppressed = suppressClick.current;
    suppressClick.current = false;
    return suppressed;
  }
  return {
    view,
    zoomBy: (direction: number) => zoomBy(direction * step),
    reset: () => setView(initial),
    down,
    move,
    up,
    key,
    consumeClick,
    maxZoom,
    panning,
  };
}
