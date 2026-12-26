import { Box, chakra, Flex } from '@chakra-ui/react';
import React from 'react';

import { Button } from 'toolkit/chakra/button';
import { DialogBody, DialogHeader } from 'toolkit/chakra/dialog';

import { parseSvgSize } from './diagramSize';

interface Props {
  src: string;
  alt: string;
}

interface Point {
  x: number;
  y: number;
}

function gesture(points: Map<number, Point>) {
  const [ a, b = a ] = points.values();
  return {
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
    distance: Math.hypot(a.x - b.x, a.y - b.y),
  };
}

const DiagramViewer = ({ src, alt }: Props) => {
  const viewport = React.useRef<HTMLDivElement>(null);
  const image = React.useRef<HTMLImageElement>(null);
  const pointers = React.useRef(new Map<number, Point>());
  const size = React.useMemo(() => parseSvgSize(src.slice(src.indexOf(',') + 1)), [ src ]);
  const scale = React.useRef(0);
  const manuallyZoomed = React.useRef(false);
  const [ percent, setPercent ] = React.useState(0);
  const [ announcedPercent, setAnnouncedPercent ] = React.useState(0);

  // Resize the image in layout so only the visible portion needs painting.
  const zoom = React.useCallback((requested: number, from?: Point, to = from) => {
    const box = viewport.current;
    const img = image.current;
    if (!box || !img || !box.clientWidth || !box.clientHeight) return;

    const fit = Math.min(box.clientWidth / size.width, box.clientHeight / size.height);
    const next = Math.max(Math.min(fit, 1), Math.min(requested || fit, Math.max(2, fit * 2)));
    const bounds = box.getBoundingClientRect();
    const center = { x: bounds.left + box.clientWidth / 2, y: bounds.top + box.clientHeight / 2 };
    const rect = img.getBoundingClientRect();
    const x = rect.width ? ((from ?? center).x - rect.left) / rect.width : 0.5;
    const y = rect.height ? ((from ?? center).y - rect.top) / rect.height : 0.5;

    img.style.width = `${ size.width * next }px`;
    img.style.height = `${ size.height * next }px`;
    box.scrollLeft = x * img.clientWidth - ((to ?? center).x - bounds.left);
    box.scrollTop = y * img.clientHeight - ((to ?? center).y - bounds.top);
    scale.current = next;
    setPercent(Math.round(next * 1000) / 10);
  }, [ size ]);

  React.useEffect(() => {
    const timer = window.setTimeout(() => setAnnouncedPercent(percent), 250);
    return () => window.clearTimeout(timer);
  }, [ percent ]);

  React.useLayoutEffect(() => {
    const box = viewport.current;
    if (!box) return;
    const fit = () => {
      if (!manuallyZoomed.current) zoom(0);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(box);

    const wheel = (event: WheelEvent) => {
      if (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
      event.preventDefault();
      const delta = event.deltaY * (event.deltaMode === 0 ? 1 : 16);
      manuallyZoomed.current = true;
      zoom(scale.current * Math.exp(-Math.sign(delta) * Math.min(1, Math.abs(delta) / 300)), { x: event.clientX, y: event.clientY });
    };
    box.addEventListener('wheel', wheel, { passive: false });
    return () => {
      observer.disconnect();
      box.removeEventListener('wheel', wheel);
    };
  }, [ zoom ]);

  const manualZoom = React.useCallback((requested: number) => {
    manuallyZoomed.current = true;
    zoom(requested);
  }, [ zoom ]);
  const zoomIn = React.useCallback(() => manualZoom(scale.current * 2), [ manualZoom ]);
  const zoomOut = React.useCallback(() => manualZoom(scale.current / 2), [ manualZoom ]);
  const actualSize = React.useCallback(() => manualZoom(1), [ manualZoom ]);
  const fitToView = React.useCallback(() => {
    manuallyZoomed.current = false;
    zoom(0);
  }, [ zoom ]);

  const start = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || pointers.current.size >= 2) return;
    if (event.pointerType === 'mouse') event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
  }, []);

  const move = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const points = pointers.current;
    if (!points.has(event.pointerId)) return;
    const before = gesture(points);
    points.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const after = gesture(points);
    if (before.distance && after.distance) {
      manuallyZoomed.current = true;
      zoom(scale.current * after.distance / before.distance, before, after);
    } else {
      event.currentTarget.scrollBy(before.x - after.x, before.y - after.y);
    }
  }, [ zoom ]);

  const end = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId);
  }, []);

  const handleKeyDown = React.useCallback((event: React.KeyboardEvent) => {
    const step = event.shiftKey ? 240 : 60;
    switch (event.key) {
      case 'ArrowLeft': viewport.current?.scrollBy(-step, 0); break;
      case 'ArrowRight': viewport.current?.scrollBy(step, 0); break;
      case 'ArrowUp': viewport.current?.scrollBy(0, -step); break;
      case 'ArrowDown': viewport.current?.scrollBy(0, step); break;
      default: return;
    }
    event.preventDefault();
  }, []);

  return (
    <Flex direction="column" flex={ 1 } minH={ 0 } onKeyDown={ handleKeyDown }>
      <DialogHeader>{ alt }</DialogHeader>
      <Flex justify="center" align="center" gap={ 2 } mb={ 3 }>
        <Button variant="outline" px={ 0 } fontSize="xl" aria-label="Zoom out" onClick={ zoomOut }>&minus;</Button>
        <Box minW="16" textAlign="center" fontVariantNumeric="tabular-nums" aria-hidden="true">{ percent }%</Box>
        <Button variant="outline" px={ 0 } fontSize="xl" aria-label="Zoom in" onClick={ zoomIn }>+</Button>
        <Button variant="outline" px={ 3 } aria-label="100% natural size" onClick={ actualSize }>100%</Button>
        <Button variant="outline" px={ 3 } aria-label="Fit diagram" onClick={ fitToView }>Fit</Button>
      </Flex>
      <Box position="absolute" w="1px" h="1px" overflow="hidden" clip="rect(0 0 0 0)" aria-live="polite">{ announcedPercent }%</Box>
      <DialogBody minH={ 0 } overflow="hidden" filter={{ _dark: 'invert(1)' }}>
        <Flex
          ref={ viewport }
          h="100%"
          overflow="auto"
          overscrollBehavior="contain"
          touchAction="none"
          userSelect="none"
          cursor="grab"
          _active={{ cursor: 'grabbing' }}
          onPointerDown={ start }
          onPointerMove={ move }
          onPointerUp={ end }
          onPointerCancel={ end }
          onLostPointerCapture={ end }
        >
          <chakra.img ref={ image } src={ src } alt={ alt } draggable={ false } flexShrink={ 0 } maxW="none" m="auto" pointerEvents="none"/>
        </Flex>
      </DialogBody>
    </Flex>
  );
};

export default DiagramViewer;
