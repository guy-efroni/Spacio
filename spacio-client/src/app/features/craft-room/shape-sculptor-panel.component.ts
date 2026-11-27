import {
  Component,
  EventEmitter,
  Input,
  OnChanges,
  Output,
  SimpleChange,
  SimpleChanges,
  computed,
  signal,
} from '@angular/core';
import {
  IFurniturePartOutlines,
  IOutlinePoint,
  OUTLINE_MAX_POINTS,
  TSculptPointKind,
  TOutlineView,
  clampOutlineCoordinate,
  createDefaultFurnitureOutlines,
  normalizeOutlinePoints,
  rectangleOutline,
} from '@spacio/shared-types';

const PAD_WIDTH = 320;
const PAD_HEIGHT = 190;
const PAD_PADDING = 18;
const DRAG_THRESHOLD_PX = 3;

interface IShapeStudioView {
  readonly key: TOutlineView;
  readonly label: string;
  readonly axis: string;
}

interface IOutlineDrag {
  readonly view: TOutlineView;
  readonly index: number;
  readonly origin: { x: number; y: number };
  readonly svg: SVGSVGElement | null;
  moved: boolean;
}

const SHAPE_STUDIO_VIEWS: readonly IShapeStudioView[] = [
  { key: 'top', label: 'Top', axis: 'X–Z' },
  { key: 'front', label: 'Front', axis: 'X–Y' },
  { key: 'side', label: 'Side', axis: 'Z–Y' },
];

@Component({
  selector: 'app-shape-sculptor-panel',
  standalone: true,
  templateUrl: './shape-sculptor-panel.component.html',
  styleUrl: './shape-sculptor-panel.component.scss',
})
export class ShapeSculptorPanelComponent implements OnChanges {
  @Input({ required: true }) public outlines!: IFurniturePartOutlines;

  @Output() public readonly outlinesChange = new EventEmitter<IFurniturePartOutlines>();
  @Output() public readonly resetView = new EventEmitter<TOutlineView>();
  @Output() public readonly closed = new EventEmitter<void>();

  public readonly views = SHAPE_STUDIO_VIEWS;
  private readonly _points = signal<IFurniturePartOutlines>(
    createDefaultFurnitureOutlines('box'),
  );
  private readonly _selectedPoint = signal<Record<TOutlineView, number>>({
    top: 0,
    front: 0,
    side: 0,
  });

  public readonly viewModels = computed(() =>
    this.views.map((view: IShapeStudioView) => ({
      ...view,
      points: this._points()[view.key],
      path: this._buildPath(this._points()[view.key]),
      selectedIndex: this._selectedPoint()[view.key],
      kindLabel: this._kindLabel(view.key),
    })),
  );

  private _drag: IOutlineDrag | null = null;

  public ngOnChanges(changes: SimpleChanges): void {
    const changed: SimpleChange | undefined = changes['outlines'];
    if (!changed || !changed.currentValue) return;
    const source: IFurniturePartOutlines = changed.currentValue as IFurniturePartOutlines;
    const copy = (points: readonly IOutlinePoint[] | undefined): IOutlinePoint[] => {
      const normalized: IOutlinePoint[] = normalizeOutlinePoints(points ?? []);
      return normalized.length >= 3 ? normalized : rectangleOutline();
    };
    this._points.set({
      top: copy(source.top),
      front: copy(source.front),
      side: copy(source.side),
    });
  }

  public pointX(point: IOutlinePoint): number {
    return PAD_PADDING + (point.x + 0.5) * (PAD_WIDTH - PAD_PADDING * 2);
  }

  public pointY(point: IOutlinePoint): number {
    return PAD_PADDING + (0.5 - point.y) * (PAD_HEIGHT - PAD_PADDING * 2);
  }

  public nextPointX(view: TOutlineView, index: number): number {
    const points: readonly IOutlinePoint[] = this._points()[view];
    const next: IOutlinePoint | undefined = points[(index + 1) % points.length];
    return next ? this.pointX(next) : PAD_WIDTH / 2;
  }

  public nextPointY(view: TOutlineView, index: number): number {
    const points: readonly IOutlinePoint[] = this._points()[view];
    const next: IOutlinePoint | undefined = points[(index + 1) % points.length];
    return next ? this.pointY(next) : PAD_HEIGHT / 2;
  }

  public isSelected(view: TOutlineView, index: number): boolean {
    return this._selectedPoint()[view] === index;
  }

  public startPointDrag(event: PointerEvent, view: TOutlineView, index: number): void {
    event.stopPropagation();
    this._selectedPoint.set({ ...this._selectedPoint(), [view]: index });
    const svg: SVGSVGElement | null = this._svgFromEvent(event);
    svg?.setPointerCapture(event.pointerId);
    this._drag = {
      view,
      index,
      origin: { x: event.clientX, y: event.clientY },
      svg,
      moved: false,
    };
  }

  public startSegmentDrag(event: PointerEvent, view: TOutlineView, index: number): void {
    event.preventDefault();
    event.stopPropagation();
    const svg: SVGSVGElement | null = this._svgFromEvent(event);
    if (!svg) return;
    const points: readonly IOutlinePoint[] = this._points()[view];
    if (points.length >= OUTLINE_MAX_POINTS) return;
    const inserted: IOutlinePoint[] = [...points];
    inserted.splice(index + 1, 0, { ...this._clientToPoint(event, svg), kind: 'smooth' });
    this._points.set({ ...this._points(), [view]: inserted });
    this._selectedPoint.set({ ...this._selectedPoint(), [view]: index + 1 });
    svg.setPointerCapture(event.pointerId);
    this._drag = {
      view,
      index: index + 1,
      origin: { x: event.clientX, y: event.clientY },
      svg,
      moved: true,
    };
    this._emit();
  }

  public onPointerMove(event: PointerEvent): void {
    const drag: IOutlineDrag | null = this._drag;
    if (!drag) return;
    event.preventDefault();
    if (
      !drag.moved &&
      Math.hypot(event.clientX - drag.origin.x, event.clientY - drag.origin.y) >
        DRAG_THRESHOLD_PX
    ) {
      drag.moved = true;
    }
    if (!drag.moved || !drag.svg) return;
    this._updatePoint(drag.view, drag.index, this._clientToPoint(event, drag.svg));
  }

  public onPointerUp(event: PointerEvent): void {
    const drag: IOutlineDrag | null = this._drag;
    if (!drag) return;
    this._drag = null;
    if (drag.svg?.hasPointerCapture(event.pointerId)) {
      drag.svg.releasePointerCapture(event.pointerId);
    }
  }

  public togglePointKind(view: TOutlineView, index: number): void {
    const points: readonly IOutlinePoint[] = this._points()[view];
    const point: IOutlinePoint | undefined = points[index];
    if (!point) return;
    this._selectedPoint.set({ ...this._selectedPoint(), [view]: index });
    this._updateKind(view, index, point.kind === 'smooth' ? 'sharp' : 'smooth');
  }

  public toggleSelectedPointKind(view: TOutlineView): void {
    const index: number = this._selectedPoint()[view];
    this.togglePointKind(view, index);
  }

  public reset(view: TOutlineView): void {
    this.resetView.emit(view);
  }

  public close(): void {
    this.closed.emit();
  }

  private _kindLabel(view: TOutlineView): TSculptPointKind {
    const points: readonly IOutlinePoint[] = this._points()[view];
    return points[this._selectedPoint()[view]]?.kind ?? 'sharp';
  }

  private _updatePoint(view: TOutlineView, index: number, point: IOutlinePoint): void {
    const points: readonly IOutlinePoint[] = this._points()[view];
    const current: IOutlinePoint | undefined = points[index];
    if (!current) return;
    const next: IOutlinePoint[] = points.map(
      (item: IOutlinePoint, itemIndex: number): IOutlinePoint =>
        itemIndex === index ? { ...point, kind: current.kind } : { ...item },
    );
    this._points.set({ ...this._points(), [view]: next });
    this._emit();
  }

  private _updateKind(view: TOutlineView, index: number, kind: TSculptPointKind): void {
    const next: IOutlinePoint[] = this._points()[view].map(
      (item: IOutlinePoint, itemIndex: number): IOutlinePoint =>
        itemIndex === index ? { ...item, kind } : { ...item },
    );
    this._points.set({ ...this._points(), [view]: next });
    this._emit();
  }

  private _emit(): void {
    const outlines: IFurniturePartOutlines = this._points();
    this.outlinesChange.emit({
      top: outlines.top.map((point: IOutlinePoint): IOutlinePoint => ({ ...point })),
      front: outlines.front.map((point: IOutlinePoint): IOutlinePoint => ({ ...point })),
      side: outlines.side.map((point: IOutlinePoint): IOutlinePoint => ({ ...point })),
    });
  }

  private _svgFromEvent(event: PointerEvent): SVGSVGElement | null {
    const target: EventTarget | null = event.target;
    return target instanceof Element
      ? (target.closest('svg') as SVGSVGElement | null)
      : null;
  }

  private _clientToPoint(event: PointerEvent, svg: SVGSVGElement): IOutlinePoint {
    const point: DOMPoint = svg.createSVGPoint();
    point.x = event.clientX;
    point.y = event.clientY;
    const matrix: DOMMatrix | null = svg.getScreenCTM();
    const transformed: DOMPoint = matrix ? point.matrixTransform(matrix.inverse()) : point;
    return {
      x: clampOutlineCoordinate(
        (transformed.x - PAD_PADDING) / (PAD_WIDTH - PAD_PADDING * 2) - 0.5,
      ),
      y: clampOutlineCoordinate(
        0.5 - (transformed.y - PAD_PADDING) / (PAD_HEIGHT - PAD_PADDING * 2),
      ),
      kind: 'sharp',
    };
  }

  private _buildPath(points: readonly IOutlinePoint[]): string {
    if (points.length === 0) return '';
    const vectors: readonly IOutlinePoint[] = points.map(
      (point: IOutlinePoint): IOutlinePoint => ({
        x: this.pointX(point),
        y: this.pointY(point),
        kind: point.kind,
      }),
    );
    const first: IOutlinePoint = vectors[0];
    const last: IOutlinePoint = vectors[vectors.length - 1];
    const start: IOutlinePoint =
      first.kind === 'smooth' ? this._midpoint(first, last) : first;
    let path: string = `M ${start.x.toFixed(2)} ${start.y.toFixed(2)}`;
    for (let index = 0; index < vectors.length; index += 1) {
      const current: IOutlinePoint = vectors[index];
      const next: IOutlinePoint = vectors[(index + 1) % vectors.length];
      if (current.kind === 'smooth') {
        const end: IOutlinePoint =
          next.kind === 'smooth' ? this._midpoint(current, next) : next;
        path += ` Q ${current.x.toFixed(2)} ${current.y.toFixed(2)} ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
        continue;
      }
      path += ` L ${current.x.toFixed(2)} ${current.y.toFixed(2)}`;
      if (next.kind === 'smooth') {
        const mid: IOutlinePoint = this._midpoint(current, next);
        path += ` L ${mid.x.toFixed(2)} ${mid.y.toFixed(2)}`;
      } else {
        path += ` L ${next.x.toFixed(2)} ${next.y.toFixed(2)}`;
      }
    }
    return `${path} Z`;
  }

  private _midpoint(first: IOutlinePoint, second: IOutlinePoint): IOutlinePoint {
    return {
      x: (first.x + second.x) / 2,
      y: (first.y + second.y) / 2,
      kind: 'sharp',
    };
  }
}
