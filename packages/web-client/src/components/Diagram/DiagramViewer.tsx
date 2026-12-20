import React, { useRef, useState, useEffect, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
import ELKModule from 'elkjs/lib/elk.bundled.js';
import type { SModelRoot, SNode, SEdge, ViewType, ElementLock } from '@systemodel/shared-types';
import { getViewConfig } from '../../config/view-config.js';
import { distributePinCoords } from './pin-distribution.js';
import { countHits, curveHits, fanCurve, nudgeOverlaps, routeOrthogonal, segmentsOf, selectObstacles, spreadAttachments } from './orthogonalRouting.js';
import type { ObstacleNode, Rect, RoutedEdge, Segment } from './orthogonalRouting.js';
import { useLocalStorage } from '../../hooks/useLocalStorage.js';
import { useTheme } from '../../store/theme.js';
import DiagramContextMenu from './DiagramContextMenu.js';
import type { ContextMenuData } from './DiagramContextMenu.js';
import SequenceRenderer from './SequenceRenderer.js';
import GridRenderer from './GridRenderer.js';
import BrowserRenderer from './BrowserRenderer.js';
import GeometryRenderer from './GeometryRenderer.js';
import { needsNumber, placeBadges, BADGE_R } from './connectionNumbers.js';
import { placeEdgeLabels, pathDirectionAt, lineDirection, bezierDirection } from './edgeLabelPlacement.js';
import type { EdgeLabelInput } from './edgeLabelPlacement.js';
import { boxWidth, textWidth, DIAGRAM_FONT } from './textMetrics.js';
import { relationRows, BOXED_RELATIONS } from './relationRows.js';
import { bySourceOrder } from './sourceOrder.js';
import { commentBox, COMMENT_LINE_H } from './commentBox.js';
import { exportSvgString, exportPngBlob, downloadFile, generateExportFilename } from '../../utils/diagram-export.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const elk = new (ELKModule as any)();

/** Gap between boxes that no layout edge ties together, when edges carry labels. */
const COMPONENT_GAP = 48;
/** Height of a container's title strip, which labels must leave free. */
const LABEL_TITLE_H = 36;
/** Room the outline itself takes: round ends, arrow points, the requirement's corner icon. */
const shapeExtra = (css: string) =>
  css.startsWith('usecase') ? 32 : css.startsWith('sendaction') || css.startsWith('acceptaction') || css.startsWith('requirement') ? 24 : 0;
/** Further places along an edge for its label, tried in this order. */
const LABEL_SPOTS = [0.4, 0.6, 0.3, 0.7, 0.2, 0.8, 0.1, 0.9, 0.05, 0.95];

/** Points of an "M x y L x y …" path. */
const routePoints = (d: string) =>
  [...d.matchAll(/[ML] (-?[\d.]+) (-?[\d.]+)/g)].map(m => ({ x: Number(m[1]), y: Number(m[2]) }));

interface DiagramViewerProps {
  model: SModelRoot | null;
  hiddenNodeIds?: Set<string>;
  hiddenEdgeIds?: Set<string>;
  storageKey?: string;
  viewMode?: 'nested' | 'tree';
  onViewModeChange?: (mode: 'nested' | 'tree') => void;
  onNodeSelect?: (range: { start: { line: number; character: number }; end: { line: number; character: number } }) => void;
  onEdgeSelect?: (range: { start: { line: number; character: number }; end: { line: number; character: number } }) => void;
  /** Called to navigate to a relation's code by kind + source/target names */
  onEdgeGoToCode?: (edgeKind: string, sourceName?: string, targetName?: string) => void;
  onHideNode?: (id: string) => void;
  onHideEdge?: (id: string) => void;
  onHideNodes?: (ids: string[]) => void;
  onHideEdges?: (ids: string[]) => void;
  /** Controlled selected node id (synced with external panels) */
  selectedNodeId?: string | null;
  /** Controlled selected edge id (synced with external panels) */
  selectedEdgeId?: string | null;
  /** Called when user clicks a node in the diagram */
  onSelectedNodeChange?: (id: string | null) => void;
  /** Called when user clicks an edge in the diagram */
  onSelectedEdgeChange?: (id: string | null) => void;
  /** Show/hide the legend overlay */
  showLegend?: boolean;
  /** Called when user toggles legend visibility */
  onToggleLegend?: () => void;
  /** Active SysML v2 standard view type */
  viewType?: ViewType;
  /** Called when user selects a different view type */
  onViewTypeChange?: (viewType: ViewType) => void;
  /** Show inherited features in definition compartments */
  showInherited?: boolean;
  /** Called when user toggles inherited features */
  onShowInheritedChange?: (show: boolean) => void;
  /** Called to show only a specific node and its descendants (hides everything else) */
  onShowOnly?: (id: string) => void;
  /** Called to reset all visibility (show all elements and edges) */
  onResetView?: () => void;
  /** Element locks for this file */
  locks?: ElementLock[];
  /** Current user ID for lock ownership */
  currentUserId?: string;
  /** Called to check out an element */
  onCheckOut?: (elementName: string) => void;
  /** Called to check in an element */
  onCheckIn?: (elementName: string) => void;
  /** Called to request a locked element from holder */
  onRequestLock?: (elementName: string) => void;
  /** Project name for export filename */
  projectName?: string;
  /** File name for export filename */
  fileName?: string;
}

// ContextMenu type imported from DiagramContextMenu
type ContextMenu = ContextMenuData;

interface SelectionRect {
  x1: number; y1: number;
  x2: number; y2: number;
}

function normalizeRect(r: SelectionRect) {
  return {
    x: Math.min(r.x1, r.x2),
    y: Math.min(r.y1, r.y2),
    w: Math.abs(r.x2 - r.x1),
    h: Math.abs(r.y2 - r.y1),
  };
}

function rectsIntersect(
  ax: number, ay: number, aw: number, ah: number,
  bx: number, by: number, bw: number, bh: number,
) {
  return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
}

function SelectionRectOverlay({ rect, scale }: { rect: SelectionRect; scale: number }) {
  const r = normalizeRect(rect);
  return (
    <rect
      x={r.x} y={r.y} width={r.w} height={r.h}
      fill="rgba(30,120,220,0.12)"
      stroke="#4a9eff"
      strokeWidth={1.5 / scale}
      strokeDasharray={`${6 / scale},${3 / scale}`}
      pointerEvents="none"
    />
  );
}

const LAYOUT_PADDING = 48;

const NODE_COLORS_DARK: Record<string, string> = {
  package:              '#2a2a3a',
  partdefinition:       '#1c3f6e',
  attributedefinition:  '#1e4d1e',
  connectiondefinition: '#4a2810',
  portdefinition:       '#3a1a5a',
  actiondefinition:     '#0f4a4a',
  statedefinition:      '#3a3a10',
  itemdefinition:       '#4a2e08',
  partusage:            '#0a2040',
  attributeusage:       '#102810',
  connectionusage:      '#2a1408',
  portusage:            '#1e0a30',
  actionusage:                '#082828',
  performactionusage:         '#082828',
  sendactionusage:            '#0a2838',
  acceptactionusage:          '#0a2838',
  ifactionusage:              '#082830',
  assignmentactionusage:      '#082830',
  forloopactionusage:         '#0a3030',
  whileloopactionusage:       '#0a3030',
  includeusecaseusage:        '#0e1a3a',
  assertconstraintusage:      '#3a1a0e',
  satisfyrequirementusage:    '#3a0e0e',
  eventoccurrenceusage:       '#1a2a1a',
  entryactionusage:           '#0a2820',
  doactionusage:              '#0a2820',
  exitactionusage:            '#0a2820',
  stateusage:                 '#202008',
  exhibitstateusage:          '#202008',
  itemusage:            '#201408',
  actionin:             '#0a2818',
  actionout:            '#2a0a0a',
  actioninout:          '#1a2828',
  requirementdefinition:       '#5a1a1a',
  requirementusage:            '#3a0e0e',
  constraintdefinition:        '#5a2a1a',
  constraintusage:             '#3a1a0e',
  interfacedefinition:         '#2a1a5a',
  interfaceusage:              '#1a0e3a',
  enumdefinition:              '#1a4a3a',
  enumusage:                   '#0e2a20',
  calcdefinition:              '#0a3a4a',
  calcusage:                   '#062028',
  allocationdefinition:        '#4a3010',
  allocationusage:             '#2a1a08',
  casedefinition:              '#1a2a4a',
  caseusage:                   '#0e1a2a',
  usecasedefinition:           '#1a2a5a',
  usecaseusage:                '#0e1a3a',
  analysiscasedefinition:      '#2a3a4a',
  analysiscaseusage:           '#1a2028',
  verificationcasedefinition:  '#3a2a4a',
  verificationcaseusage:       '#201a28',
  concerndefinition:           '#4a3a2a',
  concernusage:                '#281e14',
  viewdefinition:              '#1a3a3a',
  viewusage:                   '#0e2020',
  viewpointdefinition:         '#2a2a4a',
  viewpointusage:              '#1a1a28',
  renderingdefinition:         '#3a3a3a',
  renderingusage:              '#202020',
  metadatadefinition:          '#3a2a3a',
  metadatausage:               '#2a1a2a',
  flowusage:                   '#0a3a2a',
  successionflowusage:         '#0a3a2a',
  connectorasusage:            '#2a1408',
  bindingconnectorasusage:     '#2a1408',
  successionasusage:           '#082828',
  conjugatedportdefinition:    '#3a1a5a',
  occurrencedefinition:        '#2a3a2a',
  occurrenceusage:             '#1a2a1a',
  forknode:                    '#4a4a4a',
  joinnode:                    '#4a4a4a',
  mergenode:                   '#3a3a2a',
  decisionnode:                  '#3a3a2a',
  startnode:                   '#222222',
  donenode:                    '#222222',
  terminatenode:               '#3a3a3a',
  transitionusage:             '#2a2a2a',
  objectivemembership:         '#1a2a4a',
  subjectmembership:           '#1a2a4a',
  actormembership:             '#1a2a4a',
  stakeholdermembership:       '#1a2a4a',
  viewrenderingmembership:     '#0e2020',
  membershipexpose:            '#0e2020',
  namespaceexpose:             '#0e2020',
  referenceusage:              '#252530',
  alias:                '#2a2040',
  comment:              '#3a3520',
  stdlib:               '#0a2018',
  default:              '#252525',
};

const NODE_COLORS_LIGHT: Record<string, string> = {
  package:              '#e0e0ee',
  partdefinition:       '#c8daf0',
  attributedefinition:  '#c8e8c8',
  connectiondefinition: '#f0d8b8',
  portdefinition:       '#e0c8f0',
  actiondefinition:     '#b8e8e8',
  statedefinition:      '#e8e8b8',
  itemdefinition:       '#f0d8b0',
  partusage:            '#d8e8f8',
  attributeusage:       '#d8f0d8',
  connectionusage:      '#f8e8d0',
  portusage:            '#e8d8f8',
  actionusage:                '#d0f0f0',
  performactionusage:         '#d0f0f0',
  sendactionusage:            '#c8e8f0',
  acceptactionusage:          '#c8e8f0',
  ifactionusage:              '#c8f0e8',
  assignmentactionusage:      '#c8f0e8',
  forloopactionusage:         '#c0f0e0',
  whileloopactionusage:       '#c0f0e0',
  includeusecaseusage:        '#d8e0f8',
  assertconstraintusage:      '#f8e0d0',
  satisfyrequirementusage:    '#f8d8d8',
  eventoccurrenceusage:       '#d8f0d8',
  entryactionusage:           '#c0e8d8',
  doactionusage:              '#c0e8d8',
  exitactionusage:            '#c0e8d8',
  stateusage:                 '#f0f0d0',
  exhibitstateusage:          '#f0f0d0',
  itemusage:            '#f0e8d0',
  actionin:             '#d0f0d8',
  actionout:            '#f0d0d0',
  actioninout:          '#d8e8f0',
  requirementdefinition:       '#f0c8c8',
  requirementusage:            '#f8d8d8',
  constraintdefinition:        '#f0d0c0',
  constraintusage:             '#f8e0d0',
  interfacedefinition:         '#d0c8f0',
  interfaceusage:              '#e0d8f8',
  enumdefinition:              '#c0e8d8',
  enumusage:                   '#d0f0e8',
  calcdefinition:              '#c0e0f0',
  calcusage:                   '#d0e8f8',
  allocationdefinition:        '#f0d8b0',
  allocationusage:             '#f8e8c8',
  casedefinition:              '#c0d0e8',
  caseusage:                   '#d0d8f0',
  usecasedefinition:           '#c8d8f0',
  usecaseusage:                '#d8e0f8',
  analysiscasedefinition:      '#d0e0e8',
  analysiscaseusage:           '#d8e8f0',
  verificationcasedefinition:  '#e0d0e8',
  verificationcaseusage:       '#e8d8f0',
  concerndefinition:           '#e8d8c8',
  concernusage:                '#f0e8d8',
  viewdefinition:              '#c8e8e8',
  viewusage:                   '#d0f0f0',
  viewpointdefinition:         '#d0d0e8',
  viewpointusage:              '#d8d8f0',
  renderingdefinition:         '#e0e0e0',
  renderingusage:              '#e8e8e8',
  metadatadefinition:          '#e0d0e0',
  metadatausage:               '#e8d8e8',
  flowusage:                   '#c8e8d8',
  successionflowusage:         '#c8e8d8',
  connectorasusage:            '#f8e8d0',
  bindingconnectorasusage:     '#f8e8d0',
  successionasusage:           '#d0f0f0',
  conjugatedportdefinition:    '#e0c8f0',
  occurrencedefinition:        '#d0e0d0',
  occurrenceusage:             '#d8f0d8',
  forknode:                    '#c0c0c0',
  joinnode:                    '#c0c0c0',
  mergenode:                   '#d0d0c0',
  decisionnode:                  '#d0d0c0',
  startnode:                   '#b0b0b0',
  donenode:                    '#b0b0b0',
  terminatenode:               '#c8c8c8',
  transitionusage:             '#d8d8d8',
  objectivemembership:         '#c0d0e8',
  subjectmembership:           '#c0d0e8',
  actormembership:             '#c0d0e8',
  stakeholdermembership:       '#c0d0e8',
  viewrenderingmembership:     '#d0f0f0',
  membershipexpose:            '#d0f0f0',
  namespaceexpose:             '#d0f0f0',
  referenceusage:              '#e0e0e8',
  alias:                '#d8d0e8',
  comment:              '#f0e8c0',
  stdlib:               '#c8e8d8',
  default:              '#e8e8e8',
};

// SysML v2.0 compliant edge styles (per OMG spec formal/2025-09-03, Section 8.2.3)
// - Subclassification:    solid line, hollow triangle at general end
// - Typing (defined by):  dashed line, hollow triangle at definition end
// - Subsetting :>:        solid line, open arrow (>) at subsetted end
// - Redefinition :>>:     solid line, open arrow (>) at redefined end, bar at redefining end
// - Ref subsetting ::>:   solid line, open arrow (>) at referenced end
// - Composition:          solid line, filled diamond at owner end
// - Connection:           solid line, end adornments
// - Flow:                 solid line, filled arrowhead at target
// - Succession:           solid line, open arrowhead at target
// - Transition:           solid line, filled arrowhead at target
// - Satisfy/Verify:       dashed line, open arrowhead
// - Allocate:             dashed line, open arrowhead
// - Binding:              dashed line, open circles at both ends
const EDGE_STYLES: Record<string, { stroke: string; dash?: string; markerEnd: string; markerStart?: string; labelColor: string }> = {
  dependency:          { stroke: '#9e9e9e', dash: '6,3',     markerEnd: 'url(#tri-spec)',                                      labelColor: '#9e9e9e' },
  subsetting:          { stroke: '#9e9e9e', dash: undefined, markerEnd: 'url(#arrow-open)',                                    labelColor: '#9e9e9e' },
  redefinition:        { stroke: '#9e9e9e', dash: undefined, markerEnd: 'url(#arrow-open)',  markerStart: 'url(#bar-redef)',   labelColor: '#9e9e9e' },
  composition:         { stroke: '#9cdcfe', dash: undefined, markerEnd: '',                  markerStart: 'url(#diamond-comp)',labelColor: '#9cdcfe' },
  noncomposite:        { stroke: '#9cdcfe', dash: undefined, markerEnd: '',                  markerStart: 'url(#diamond-noncomp)',labelColor: '#9cdcfe' },
  crossing:            { stroke: '#9e9e9e', dash: undefined, markerEnd: 'url(#arrow-open)',                                    labelColor: '#9e9e9e' },
  association:         { stroke: '#777',    dash: undefined, markerEnd: 'url(#arrow-assoc)',                                   labelColor: '#777'    },
  flow:                { stroke: '#4ec9b0', dash: undefined, markerEnd: 'url(#arrow-flow-filled)',                             labelColor: '#4ec9b0' },
  succession:          { stroke: '#4ec9b0', dash: undefined, markerEnd: 'url(#arrow-open)',                                    labelColor: '#4ec9b0' },
  transition:          { stroke: '#4ec9b0', dash: undefined, markerEnd: 'url(#arrow-flow-filled)',                             labelColor: '#4ec9b0' },
  typereference:       { stroke: '#6a7a8a', dash: '4,3',     markerEnd: 'url(#tri-typeref)',                                   labelColor: '#6a7a8a' },
  referencesubsetting: { stroke: '#9e9e9e', dash: undefined, markerEnd: 'url(#arrow-open)',                                    labelColor: '#9e9e9e' },
  satisfy:             { stroke: '#e06060', dash: '6,3',     markerEnd: 'url(#arrow-satisfy)',                                 labelColor: '#e06060' },
  verify:              { stroke: '#60b060', dash: '6,3',     markerEnd: 'url(#arrow-verify)',                                  labelColor: '#60b060' },
  allocate:            { stroke: '#c0a060', dash: '6,3',     markerEnd: 'url(#arrow-allocate)',                                labelColor: '#c0a060' },
  successionflow:      { stroke: '#4ec9b0', dash: '6,3',     markerEnd: 'url(#arrow-flow-filled)',                             labelColor: '#4ec9b0' },
  message:             { stroke: '#c0a0e0', dash: undefined, markerEnd: 'url(#arrow-message)',                                labelColor: '#c0a0e0' },
  bind:                { stroke: '#9090c0', dash: '4,3',     markerEnd: 'url(#circle-bind-end)',  markerStart: 'url(#circle-bind-start)', labelColor: '#9090c0' },
  annotate:            { stroke: '#a0a060', dash: '4,3',     markerEnd: '',                                                     labelColor: '#a0a060' },
  conjugation:         { stroke: '#9a7aba', dash: '4,3',     markerEnd: 'url(#arrow-open)',                                    labelColor: '#9a7aba' },
};
const DEFAULT_EDGE_STYLE = EDGE_STYLES.association;

// SysML v2: definitions have sharp corners, usages have rounded corners, packages have sharp + tab
const DEF_CLASSES = new Set([
  'package', 'partdefinition', 'attributedefinition', 'connectiondefinition',
  'portdefinition', 'actiondefinition', 'statedefinition', 'itemdefinition',
  'requirementdefinition', 'constraintdefinition', 'interfacedefinition', 'enumdefinition',
  'calcdefinition', 'allocationdefinition', 'casedefinition', 'usecasedefinition',
  'analysiscasedefinition', 'verificationcasedefinition',
  'concerndefinition', 'viewdefinition', 'viewpointdefinition',
  'renderingdefinition', 'metadatadefinition', 'conjugatedportdefinition', 'occurrencedefinition',
]);
const isDefinition = (cssClass: string) => DEF_CLASSES.has(cssClass);
const isPackage = (cssClass: string) => cssClass === 'package';
const isComment = (cssClass: string) => cssClass === 'comment';
// Per spec: state defs also use rounded corners (Section 8.2.3.18)
const nodeRadius = (cssClass: string) => (isDefinition(cssClass) && cssClass !== 'statedefinition') || cssClass === 'stdlib' ? 0 : 10;
const CONTROL_CSS = new Set(['forknode', 'joinnode', 'mergenode', 'decisionnode', 'startnode', 'donenode', 'terminatenode']);
const PORT_CSS = new Set(['portusage']);
// Relations that make up the product tree; a tree layout draws these.
const TREE_STRUCTURE = new Set(['composition', 'noncomposite', 'specialization']);
const LIST_ROWS = 12;
const PARAM_CSS = new Set(['actionin', 'actionout', 'actioninout']);
const PORT_BORDER_SIZE = 16;

export default function DiagramViewer({
  model, hiddenNodeIds, hiddenEdgeIds, storageKey, viewMode = 'nested', onViewModeChange, onNodeSelect, onEdgeSelect, onEdgeGoToCode, onHideNode, onHideEdge,
  onHideNodes, onHideEdges,
  selectedNodeId: controlledNodeId, selectedEdgeId: controlledEdgeId,
  onSelectedNodeChange, onSelectedEdgeChange,
  showLegend = true,
  onToggleLegend,
  viewType = 'general',
  onViewTypeChange,
  showInherited = false,
  onShowInheritedChange,
  onShowOnly, onResetView,
  locks, currentUserId, onCheckOut, onCheckIn, onRequestLock,
  projectName = '', fileName = '',
}: DiagramViewerProps) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  // Phase 1 (KARAR-1): renderer-produced SLabels may carry data.i18nKey for
  // structural strings (e.g. 'state_machine.compartment_entry'). Translate
  // at display time; fall back to label.text (English) when no key is set.
  const labelText = (label: { text: string; data?: Record<string, unknown> }): string => {
    const key = label.data?.i18nKey;
    return typeof key === 'string' ? tr(key) : label.text;
  };
  const NODE_COLORS = NODE_COLORS_LIGHT;
  // Themed SVG text/stroke colors
  const svgText = '#1a1a2e';
  const svgTextSub = '#3a4a6a';
  const svgTextDim = '#777';
  const svgStroke = '#8a8aaa';
  const svgPkgStroke = '#9a9ab0';
  const svgPkgText = '#2a2a4a';
  const svgPkgLabel = '#5a5a8a';
  const svgCtrlFill = '#555';
  const svgCtrlStroke = '#999';
  const svgPortText = '#5a3a8a';
  const svgPortStroke = '#9a7aba';
  const svgCommentText = '#4a4020';
  const svgCommentBody = '#6a6040';
  const svgCommentLabel = '#7a6a30';
  const svgCommentStroke = '#b0a060';
  const svgCommentFill = '#f0e8c0';
  const svgCommentFold = '#e0d8b0';
  const svgAttrText = '#3a5a7a';
  const svgLegendText = '#333';
  // IV is always nested per SysML v2 spec (Section 9.2.20, 8.2.3.11):
  // "Default compartment for a part" — nested features as nested nodes with boundary ports
  const effectiveViewMode: 'nested' | 'tree' = viewMode;
  const vcfg = useMemo(() => getViewConfig(viewType), [viewType]);

  // Lock lookup by element name
  const lockMap = useMemo(() => {
    const map = new Map<string, ElementLock>();
    if (locks) locks.forEach(l => map.set(l.elementName, l));
    return map;
  }, [locks]);

  const svgRef = useRef<SVGSVGElement>(null);
  const [exporting, setExporting] = useState<'png' | 'svg' | null>(null);
  const [showExportMenu, setShowExportMenu] = useState(false);
  // Close export dropdown on outside click
  useEffect(() => {
    if (!showExportMenu) return;
    const close = () => setShowExportMenu(false);
    // Defer so the opening click doesn't immediately close
    const id = setTimeout(() => document.addEventListener('click', close), 0);
    return () => { clearTimeout(id); document.removeEventListener('click', close); };
  }, [showExportMenu]);
  const [transform, setTransform] = useState({ x: 0, y: 0, scale: 1 });
  const [contextMenu, setContextMenu] = useState<ContextMenu | null>(null);
  const transformRef = useRef(transform);
  useEffect(() => { transformRef.current = transform; }, [transform]);

  const dragging = useRef(false);
  const dragStart = useRef({ x: 0, y: 0 });

  // Multi-selection state
  const [multiSelectedNodeIds, setMultiSelectedNodeIds] = useState<Set<string>>(new Set());
  const selecting = useRef(false);
  const selectionBoundsRef = useRef<DOMRect | null>(null);
  const [selectionRect, setSelectionRect] = useState<SelectionRect | null>(null);
  const selectionRectRef = useRef<SelectionRect | null>(null);

  const [sizeOverrides, setSizeOverrides] = useLocalStorage<Map<string, { w: number; h: number }>>(
    storageKey ? `${storageKey}:sizes` : '',
    new Map(),
  );
  const [positionOverrides, setPositionOverrides] = useLocalStorage<Map<string, { x: number; y: number }>>(
    storageKey ? `${storageKey}:positions` : '',
    new Map(),
  );
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [internalSelectedNodeId, setInternalSelectedNodeId] = useState<string | null>(null);
  const [internalSelectedEdgeId, setInternalSelectedEdgeId] = useState<string | null>(null);

  // Use controlled props if provided, otherwise internal state
  const selectedNodeId = controlledNodeId !== undefined ? controlledNodeId : internalSelectedNodeId;
  const selectedEdgeId = controlledEdgeId !== undefined ? controlledEdgeId : internalSelectedEdgeId;

  const [positions, setPositions] = useState<Map<string, { x: number; y: number }>>(new Map());
  const [layoutPending, setLayoutPending] = useState(false);
  const [layoutTrigger, setLayoutTrigger] = useState(0);
  const positionOverridesRef = useRef(positionOverrides);
  positionOverridesRef.current = positionOverrides;

  // IBD: container sizes computed by ELK compound layout
  const [layoutSizes, setIbdSizes] = useState(new Map<string, { w: number; h: number }>());

  // ELK-computed edge routes: edge id → SVG path string (all modes)
  const [elkEdgeRoutes, setElkEdgeRoutes] = useState(new Map<string, string>());
  // "usage : Type" edges repeat what the box already says (its title reads
  // `motor : Motor`) and pull long lines across the diagram to the type, often to
  // built-in types such as Real. Hidden by default in the nested view; the
  // toolbar's "Type links" button shows them. The tree view always keeps them.
  const [showTypeEdges, setShowTypeEdges] = useState(false);
  const [showRelations, setShowRelations] = useState(false);
  // The line, number or list row under the pointer: its connection stands out.
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);

  const allNodes = useMemo(
    () => model?.children.filter((c): c is SNode => c.type === 'node') ?? [],
    [model],
  );
  const allNodeMap = useMemo(
    () => new Map(allNodes.map(n => [n.id, n])),
    [allNodes],
  );
  const allEdges = useMemo(
    () => model?.children.filter((c): c is SEdge => c.type === 'edge') ?? [],
    [model],
  );

  const nodes = useMemo(() => {
    const hidden = hiddenNodeIds ?? new Set<string>();
    return allNodes.filter((n) => !hidden.has(n.id));
  }, [allNodes, hiddenNodeIds]);

  const nodeMap = useMemo(() => new Map(nodes.map(n => [n.id, n])), [nodes]);

  // Clear all positions when the set of visible nodes changes (prevents stale edge rendering)
  const nodeIdSetKey = useMemo(() => [...nodes].map(n => n.id).sort().join(','), [nodes]);
  const prevNodeIdSetKey = useRef(nodeIdSetKey);
  useEffect(() => {
    if (prevNodeIdSetKey.current !== nodeIdSetKey) {
      prevNodeIdSetKey.current = nodeIdSetKey;
      setPositions(new Map());
      setIbdSizes(new Map());
      setElkEdgeRoutes(new Map());
      setPositionOverrides(new Map());
      // Interaction state that referenced the previous node set is now stale
      // (Bug-RENDER-01 Defect #3): a multi-selection / open context-menu / hover
      // pointing at a node from the old model must not survive the switch.
      // Fires on any visible-node-set change (model switch, view switch, hide/show),
      // consistent with the layout reset above.
      setMultiSelectedNodeIds(prev => (prev.size === 0 ? prev : new Set()));
      setSelectionRect(null);
      setContextMenu(null);
      setHoveredNodeId(null);
    }
  }, [nodeIdSetKey]);

  // Nested view: satisfy/allocate are written in the boxes; their lines show on demand
  const boxRelations = effectiveViewMode === 'nested' && !showRelations;
  const shownEdges = useMemo(() => {
    const visibleIds = new Set(nodes.map((n) => n.id));
    const hiddenE = hiddenEdgeIds ?? new Set<string>();
    const dropTypeEdges = effectiveViewMode === 'nested' && !showTypeEdges;
    return allEdges.filter((e) =>
      visibleIds.has(e.sourceId) && visibleIds.has(e.targetId) && !hiddenE.has(e.id) &&
      !(dropTypeEdges && e.cssClasses?.[0] === 'typereference'),
    );
  }, [allEdges, nodes, hiddenEdgeIds, effectiveViewMode, showTypeEdges]);
  const edges = useMemo(
    () => (boxRelations ? shownEdges.filter((e) => !BOXED_RELATIONS.has(e.cssClasses?.[0] ?? '')) : shownEdges),
    [shownEdges, boxRelations],
  );
  const relRows = useMemo(() => relationRows(boxRelations ? shownEdges : [], (id) => {
    const node = nodeMap.get(id);
    return node && (node.children.find((c) => c.id.endsWith('__label'))?.text ?? id);
  }), [shownEdges, boxRelations, nodeMap]);
  const hasBoxedRelations = useMemo(() => allEdges.some((e) => BOXED_RELATIONS.has(e.cssClasses?.[0] ?? '')), [allEdges]);

  const hasTypeEdges = useMemo(() => allEdges.some((e) => e.cssClasses?.[0] === 'typereference'), [allEdges]);

  // Auto-derive multi-selected edges: edges where both endpoints are multi-selected
  const multiSelectedEdgeIds = useMemo(() => {
    if (multiSelectedNodeIds.size === 0) return new Set<string>();
    const edgeIds = new Set<string>();
    for (const e of edges) {
      if (multiSelectedNodeIds.has(e.sourceId) && multiSelectedNodeIds.has(e.targetId)) {
        edgeIds.add(e.id);
      }
    }
    return edgeIds;
  }, [multiSelectedNodeIds, edges]);

  // Derive parent-child relationships directly from composition edges.
  // Each composition edge means: source owns target (target is nested inside source).
  const parentOf = useMemo(() => {
    const map = new Map<string, string>();
    for (const e of allEdges) {
      if (e.cssClasses?.[0] === 'composition' || e.cssClasses?.[0] === 'noncomposite') map.set(e.targetId, e.sourceId);
    }
    return map;
  }, [allEdges]);

  const childrenOf = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const [child, parent] of parentOf) {
      const arr = map.get(parent) ?? [];
      arr.push(child);
      map.set(parent, arr);
    }
    for (const arr of map.values()) arr.sort((a, b) => bySourceOrder(allNodeMap.get(a), allNodeMap.get(b)));
    return map;
  }, [parentOf, allNodeMap]);

  const visibleNodeIds = useMemo(() => new Set(nodes.map(n => n.id)), [nodes]);

  const CONTROL_NODE_CSS = new Set(['forknode', 'joinnode', 'mergenode', 'decisionnode', 'startnode', 'donenode', 'terminatenode']);

  const effectiveSize = useCallback((node: SNode) => {
    const override = sizeOverrides.get(node.id);
    if (override) {
      return { w: override.w, h: Math.max(override.h, node.size.height) };
    }

    // Small boundary squares only in nested mode (when configured for this view)
    const css = node.cssClasses?.[0];
    if (effectiveViewMode === 'nested' && css && vcfg.pinCssClasses.has(css)) {
      return { w: PORT_BORDER_SIZE, h: PORT_BORDER_SIZE };
    }

    // Control nodes keep their fixed sizes (bar, diamond, circle)
    if (css && CONTROL_NODE_CSS.has(css)) {
      return { w: node.size.width, h: node.size.height };
    }

    // Comment/doc notes: the same box the drawing uses
    if (css === 'comment') {
      const box = commentBox(
        node.children.find((c) => c.id.endsWith('__label'))?.text ?? '',
        node.children.find((c) => c.id.includes('__usage__'))?.text ?? '',
      );
      return { w: box.w, h: box.h };
    }

    // Dynamically compute size based on content labels
    const kindLabel = node.children.find((c) => c.id.endsWith('__kind'));
    const nameLabel = node.children.find((c) => c.id.endsWith('__label'));
    const attrLabels = node.children.filter((c) => c.id.includes('__usage__') || c.id.includes('__inherited__'));

    // As wide as the text needs, whatever the server guessed
    const w = boxWidth(
      kindLabel?.text ?? '', nameLabel?.text ?? '', [...attrLabels.map((l) => labelText(l)), ...(relRows.get(node.id) ?? [])],
      shapeExtra(css ?? ''),
    );
    const rowCount = attrLabels.length + (relRows.get(node.id)?.length ?? 0);
    const h = rowCount > 0 ? 40 + 6 + rowCount * 17 + 4 : node.size.height;
    return { w, h };
  }, [sizeOverrides, viewType, relRows]);


  const visibleKey = useMemo(() => nodes.map((n) => n.id).sort().join(','), [nodes]);
  const sizesKey = useMemo(() => nodes.map((n) => { const s = effectiveSize(n); return `${n.id}:${s.w}x${s.h}`; }).join(','), [nodes, effectiveSize]);
  const edgesKey = useMemo(() => edges.map((e) => `${e.sourceId}→${e.targetId}`).sort().join(','), [edges]);
  // Stable string key for positions — avoids Map reference changes triggering recomputation
  const positionsKey = useMemo(() => {
    const parts: string[] = [];
    for (const [id, p] of positions) parts.push(`${id}:${Math.round(p.x)},${Math.round(p.y)}`);
    for (const [id, p] of positionOverrides) parts.push(`o${id}:${Math.round(p.x)},${Math.round(p.y)}`);
    for (const [id, s] of layoutSizes) parts.push(`s${id}:${s.w},${s.h}`);
    return parts.join('|');
  }, [positions, layoutSizes, positionOverrides]);


  // ── ELK layout (General View) ──────────────────────────────────
  useEffect(() => {
    if (nodes.length === 0) return;
    let cancelled = false;
    setLayoutPending(true);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let elkGraph: any;

    if (effectiveViewMode === 'tree') {
      // ── Tree View: flat layout, all nodes at root, all edges routed by ELK ──
      const elkChildren = nodes.map(n => {
        const { w, h } = effectiveSize(n);
        return { id: n.id, width: w, height: h };
      });

      const elkEdges = edges.map(e => ({
        id: e.id,
        sources: [e.sourceId],
        targets: [e.targetId],
      }));

      elkGraph = {
        id: 'graph',
        layoutOptions: {
          'elk.algorithm': 'layered',
          'elk.direction': 'DOWN',
          'elk.spacing.nodeNode': '40',
          'elk.layered.spacing.nodeNodeBetweenLayers': '60',
          'elk.edgeRouting': 'ORTHOGONAL',
        },
        children: elkChildren,
        edges: elkEdges,
      };
    } else {
      // ── Nested View: compound ELK layout (recursive, respects expand state) ──
      const elkVisibleIds = visibleNodeIds ?? new Set(nodes.map(n => n.id));

      // Behavioural container kinds: use DOWN direction + succession edges for flow ordering
      const BEHAVIOURAL_KINDS = new Set([
        'actiondefinition', 'actionusage', 'performactionusage',
        'sendactionusage', 'acceptactionusage', 'ifactionusage', 'assignmentactionusage',
        'forloopactionusage', 'whileloopactionusage', 'includeusecaseusage',
        'statedefinition', 'stateusage', 'exhibitstateusage',
        'portdefinition',
        'casedefinition', 'caseusage',
        'usecasedefinition', 'usecaseusage',
        'analysiscasedefinition', 'analysiscaseusage',
        'verificationcasedefinition', 'verificationcaseusage',
      ]);

      // Index flow edges by parent container for behavioural containers.
      // When a container is hidden, find the nearest visible ancestor so
      // succession edges are still used for layout.
      function effectiveParent(nodeId: string): string | undefined {
        let cur = parentOf.get(nodeId);
        while (cur && !elkVisibleIds.has(cur)) cur = parentOf.get(cur);
        return cur;
      }
      const FLOW_EDGE_LAYOUT = { 'elk.layered.priority.direction': '10' };
      const flowEdgesByParent = new Map<string, Array<{ id: string; sources: string[]; targets: string[]; layoutOptions?: Record<string, string> }>>();
      for (const e of allEdges) {
        const ek = e.cssClasses?.[0];
        if (ek !== 'flow' && ek !== 'succession' && ek !== 'transition') continue;
        if (!elkVisibleIds.has(e.sourceId) || !elkVisibleIds.has(e.targetId)) continue;
        // Both source and target must share the same effective parent
        const srcParent = effectiveParent(e.sourceId);
        const tgtParent = effectiveParent(e.targetId);
        if (srcParent && srcParent === tgtParent) {
          const arr = flowEdgesByParent.get(srcParent) ?? [];
          arr.push({ id: e.id, sources: [e.sourceId], targets: [e.targetId], layoutOptions: FLOW_EDGE_LAYOUT });
          flowEdgesByParent.set(srcParent, arr);
        } else if (srcParent && tgtParent && srcParent !== tgtParent) {
          // Pin-to-pin flow: lift to action-usage-to-action-usage for layout ordering
          // srcParent and tgtParent are sibling action usages — find their common grandparent
          const srcGrand = effectiveParent(srcParent);
          const tgtGrand = effectiveParent(tgtParent);
          if (srcGrand && srcGrand === tgtGrand) {
            const arr = flowEdgesByParent.get(srcGrand) ?? [];
            arr.push({ id: `${e.id}__layout`, sources: [srcParent], targets: [tgtParent], layoutOptions: FLOW_EDGE_LAYOUT });
            flowEdgesByParent.set(srcGrand, arr);
          }
        }
      }

      // Edge labels need a free strip between boxes, so a diagram that has any
      // is laid out with wider gaps.
      const hasEdgeLabels = edges.some(e => {
        const k = e.cssClasses?.[0];
        return k !== 'composition' && k !== 'noncomposite' && !!e.children[0]?.text;
      });

      const MODEL_ORDER = {
        'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
        'elk.layered.crossingMinimization.forceNodeModelOrder': 'true',
      };
      const visiting = new Set<string>();
      const MAX_ELK_DEPTH = 50;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      function buildElkNode(nodeId: string, depth = 0): any {
        if (depth > MAX_ELK_DEPTH || visiting.has(nodeId)) return { id: nodeId, width: 140, height: 50 };
        visiting.add(nodeId);
        const n = nodeMap.get(nodeId);
        const { w, h } = n ? effectiveSize(n) : { w: 140, h: 50 };
        const cssClass = n?.cssClasses?.[0] ?? 'default';
        const childIds = (childrenOf.get(nodeId) ?? []).filter(id => elkVisibleIds.has(id));

        if (childIds.length > 0) {
          const isPkgNode = cssClass === 'package';
          const isBehavioural = BEHAVIOURAL_KINDS.has(cssClass);
          // Detect containers that have flow edges (succession/flow/transition)
          // even if the container itself isn't a behavioural kind (e.g. package with actions)
          const hasFlowEdges = flowEdgesByParent.has(nodeId);
          const isBehaviouralOrFlow = isBehavioural || hasFlowEdges;
          // Check if all children are small pins (actionin/actionout/actioninout/portusage)
          const allChildrenArePins = vcfg.compactPinContainers && childIds.every(cId => {
            const cn = nodeMap.get(cId);
            const cc = cn?.cssClasses?.[0] ?? '';
            return vcfg.pinCssClasses.has(cc);
          });
          // Use DOWN layout for packages, behavioural, containers with flow edges, and containers with 3+ children
          // (RIGHT direction causes horizontal cramming with many children)
          const isDownLayout = isPkgNode || isBehaviouralOrFlow || childIds.length >= 3;
          const minW = allChildrenArePins ? Math.max(w, 80) : Math.max(w, 60);
          const minH = allChildrenArePins ? Math.max(h, 40) : Math.max(h, isPkgNode ? 64 : 56);

          // Collect internal flow edges for behavioural containers or any container with successions
          const internalEdges = isBehaviouralOrFlow ? (flowEdgesByParent.get(nodeId) ?? []) : [];

          const padTop = (isPkgNode ? 44 : allChildrenArePins ? 30 : 46) + (relRows.get(nodeId)?.length ?? 0) * 17;
          const padSide = isPkgNode ? 10 : allChildrenArePins ? 10 : isBehavioural ? 16 : 10;
          const padBottom = 10;

          // Without flow edges there is nothing to layer: pack the boxes row by row, in the order written
          const inOrder = !isBehaviouralOrFlow && !allChildrenArePins;

          const result = {
            id: nodeId,
            layoutOptions: inOrder ? {
              'elk.padding': `[top=${padTop},left=${padSide},bottom=${padBottom},right=${padSide}]`,
              'elk.algorithm': 'rectpacking',
              'elk.aspectRatio': '1.5',
              'elk.spacing.nodeNode': hasEdgeLabels ? '24' : '8',
              'elk.nodeSize.constraints': 'MINIMUM_SIZE',
              'elk.nodeSize.minimum': `(${minW},${minH})`,
            } : {
              ...MODEL_ORDER,
              'elk.padding': `[top=${padTop},left=${padSide},bottom=${padBottom},right=${padSide}]`,
              'elk.algorithm': 'layered',
              'elk.direction': isDownLayout ? 'DOWN' : 'RIGHT',
              'elk.spacing.nodeNode': isPkgNode && !hasFlowEdges ? '14' : isBehaviouralOrFlow ? String(vcfg.behavioralNodeSpacing) : '12',
              'elk.layered.spacing.nodeNodeBetweenLayers': isPkgNode && !hasFlowEdges ? '22' : isBehaviouralOrFlow ? String(vcfg.behavioralLayerSpacing) : '18',
              ...(isBehaviouralOrFlow ? { 'elk.spacing.edgeNode': '20' } : {}),
              'elk.edgeRouting': 'ORTHOGONAL',
              ...(hasEdgeLabels ? { 'elk.spacing.componentComponent': String(COMPONENT_GAP) } : {}),
              'elk.layered.crossingMinimization.strategy': 'LAYER_SWEEP',
              'elk.nodeSize.constraints': 'MINIMUM_SIZE',
              'elk.nodeSize.minimum': `(${minW},${minH})`,
            },
            children: childIds.map(cId => buildElkNode(cId, depth + 1)),
            ...(internalEdges.length > 0 ? { edges: internalEdges } : {}),
          };
          visiting.delete(nodeId);
          return result;
        }
        visiting.delete(nodeId);
        return { id: nodeId, width: w, height: h };
      }

      // A node is top-level if it has no parent, or its parent is hidden (not visible)
      const topLevel = nodes.filter(n => {
        if (!elkVisibleIds.has(n.id)) return false;
        const pid = parentOf.get(n.id);
        return !pid || !elkVisibleIds.has(pid);
      }).sort(bySourceOrder);
      const elkChildren = topLevel.map(n => buildElkNode(n.id));
      const topLevelIds = new Set(topLevel.map(n => n.id));

      // Build map: nodeId → top-level ancestor id
      function topAncestor(id: string): string | undefined {
        let cur = id;
        while (cur) {
          if (topLevelIds.has(cur)) return cur;
          const p = parentOf.get(cur);
          if (!p) return undefined;
          cur = p;
        }
        return undefined;
      }

      // Collect cross-container edges AND top-level flow edges
      const crossEdgePairs = new Set<string>();
      const crossElkEdges: Array<{ id: string; sources: string[]; targets: string[] }> = [];
      // Also collect flow edges whose endpoints are top-level (orphaned from hidden container)
      const topLevelFlowEdges: Array<{ id: string; sources: string[]; targets: string[] }> = [];
      for (const e of edges) {
        const ek3 = e.cssClasses?.[0];
        if (ek3 === 'composition' || ek3 === 'noncomposite') continue;
        // Flow/succession edges between top-level nodes go directly into top-level layout
        if (ek3 === 'flow' || ek3 === 'succession' || ek3 === 'transition') {
          const srcTop = topAncestor(e.sourceId);
          const tgtTop = topAncestor(e.targetId);
          if (srcTop && tgtTop && srcTop !== tgtTop) {
            // Both are top-level themselves — add as direct flow edge for layout
            if (topLevelIds.has(e.sourceId) && topLevelIds.has(e.targetId)) {
              topLevelFlowEdges.push({ id: e.id, sources: [e.sourceId], targets: [e.targetId] });
            }
          }
          continue;
        }
        const srcTop = topAncestor(e.sourceId);
        const tgtTop = topAncestor(e.targetId);
        if (!srcTop || !tgtTop || srcTop === tgtTop) continue;
        const pairKey = srcTop < tgtTop ? `${srcTop}|${tgtTop}` : `${tgtTop}|${srcTop}`;
        if (crossEdgePairs.has(pairKey)) continue;
        crossEdgePairs.add(pairKey);
        crossElkEdges.push({ id: `cross_${pairKey}`, sources: [srcTop], targets: [tgtTop] });
      }

      const allTopEdges = [...crossElkEdges, ...topLevelFlowEdges];
      const hasCrossEdges = crossElkEdges.length > 0;
      const hasTopFlowEdges = topLevelFlowEdges.length > 0;
      elkGraph = {
        id: 'graph',
        layoutOptions: !hasCrossEdges && !hasTopFlowEdges ? {
          'elk.algorithm': 'rectpacking',
          'elk.aspectRatio': '1.5',
          'elk.spacing.nodeNode': '16',
        } : {
          ...MODEL_ORDER,
          'elk.algorithm': 'layered',
          'elk.direction': 'DOWN',
          'elk.spacing.nodeNode': hasCrossEdges ? '60' : hasTopFlowEdges ? '24' : '28',
          'elk.layered.spacing.nodeNodeBetweenLayers': hasCrossEdges ? '70' : hasTopFlowEdges ? '32' : '36',
          ...(hasCrossEdges ? { 'elk.spacing.edgeNode': '30' } : {}),
        },
        children: elkChildren,
        edges: allTopEdges,
      };
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    elk.layout(elkGraph).then((result: any) => {
      if (cancelled) return;

      const newPositions = new Map<string, { x: number; y: number }>();
      const newIbdSizes = new Map<string, { w: number; h: number }>();

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      function collectPos(elkNode: any, ox: number, oy: number) {
        const ax = (elkNode.x ?? 0) + ox;
        const ay = (elkNode.y ?? 0) + oy;
        newPositions.set(elkNode.id, { x: ax, y: ay });
        if (elkNode.width != null && elkNode.height != null) {
          newIbdSizes.set(elkNode.id, { w: elkNode.width, h: elkNode.height });
        }
        for (const child of elkNode.children ?? []) collectPos(child, ax, ay);
      }
      for (const child of result.children ?? []) collectPos(child, 0, 0);

      // Snap pin nodes to parent boundary (nested mode only, config-driven).
      //
      // [Slice 6b W3' — K2.2 fix] Two passes instead of one. ELK places pins as
      // ordinary interior children and gives no anti-collision guarantee, so
      // multiple pins on the same parent could land on the same ELK coordinate
      // and snap to the *same* boundary point (Tarayıcı: interfaces had 6 port
      // pairs at one bbox). That coincidence also collapsed their edges to a
      // single `d` (K1), since routeOrthogonal derives the path from node
      // centres. We now group pins by (parent, side) and distribute them along
      // the side with a minimum centre-to-centre gap, re-centred on the group's
      // original mean. Single-pin groups and already-spaced groups are
      // unchanged (shift === 0, forward-resolve is the identity) — no
      // cross-view regression for state-machine / AFV / STV / general.
      if (effectiveViewMode === 'nested' && vcfg.pinCssClasses.size > 0) {
        const half = PORT_BORDER_SIZE / 2;
        const PIN_MIN_GAP = PORT_BORDER_SIZE + 4; // min centre-to-centre spacing along a side
        const pp = vcfg.pinPlacement;

        type PinSide = 'left' | 'right' | 'top' | 'bottom';
        interface PinGroup {
          side: PinSide;
          parentPos: { x: number; y: number };
          parentSz: { w: number; h: number };
          pins: { id: string; along: number }[];   // `along` = centre coord along the side (y for L/R, x for T/B)
        }
        const groups = new Map<string, PinGroup>();

        // Pass 1 — classify each pin to a side, bucket by (parent, side).
        for (const n of nodes) {
          const css = n.cssClasses?.[0] ?? '';
          if (!vcfg.pinCssClasses.has(css)) continue;
          const pid = parentOf.get(n.id);
          if (!pid) continue;
          const parentPos = newPositions.get(pid);
          const parentSz = newIbdSizes.get(pid);
          const pinPos = newPositions.get(n.id);
          if (!parentPos || !parentSz || !pinPos) continue;

          const cx = pinPos.x + half;
          const cy = pinPos.y + half;
          const dir = n.data?.direction as 'in' | 'out' | 'inout' | undefined;

          // Determine side from config placement
          let side: PinSide;
          const placement = dir ? pp[dir] : 'nearest';
          if (placement === 'nearest') {
            const dL = Math.abs(cx - parentPos.x);
            const dR = Math.abs(cx - (parentPos.x + parentSz.w));
            const dT = Math.abs(cy - parentPos.y);
            const dB = Math.abs(cy - (parentPos.y + parentSz.h));
            const minD = Math.min(dL, dR, dT, dB);
            side = minD === dR ? 'right' : minD === dT ? 'top' : minD === dB ? 'bottom' : 'left';
          } else {
            side = placement;
          }

          const along = side === 'left' || side === 'right' ? cy : cx;
          const key = `${pid}|${side}`;
          let g = groups.get(key);
          if (!g) { g = { side, parentPos, parentSz, pins: [] }; groups.set(key, g); }
          g.pins.push({ id: n.id, along });
        }

        // Pass 2 — distribute each (parent, side) group, then straddle the edge.
        // distributePinCoords enforces the min gap, preserves order, re-centres
        // on the original mean, and is the identity for single/already-spaced
        // groups (see pin-distribution.ts — regression-safe across views).
        for (const g of groups.values()) {
          const { side, parentPos, parentSz, pins } = g;
          const distributed = distributePinCoords(pins.map(p => p.along), PIN_MIN_GAP);

          for (let i = 0; i < pins.length; i++) {
            const along = distributed[i];
            if (side === 'left') {
              newPositions.set(pins[i].id, { x: parentPos.x - half, y: along - half });
            } else if (side === 'right') {
              newPositions.set(pins[i].id, { x: parentPos.x + parentSz.w - half, y: along - half });
            } else if (side === 'top') {
              newPositions.set(pins[i].id, { x: along - half, y: parentPos.y - half });
            } else {
              newPositions.set(pins[i].id, { x: along - half, y: parentPos.y + parentSz.h - half });
            }
            newIbdSizes.set(pins[i].id, { w: PORT_BORDER_SIZE, h: PORT_BORDER_SIZE });
          }
        }
      }

      // Collect ELK-computed edge routes from all levels (top-level + internal container edges)
      const newEdgeRoutes = new Map<string, string>();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      function collectEdgeRoutes(elkNode: any, ox: number, oy: number) {
        for (const elkEdge of elkNode.edges ?? []) {
          if (!elkEdge.sections || elkEdge.sections.length === 0) continue;
          const pathParts: string[] = [];
          for (const section of elkEdge.sections) {
            const start = section.startPoint;
            pathParts.push(`M ${start.x + ox} ${start.y + oy}`);
            for (const bp of section.bendPoints ?? []) {
              pathParts.push(`L ${bp.x + ox} ${bp.y + oy}`);
            }
            const end = section.endPoint;
            pathParts.push(`L ${end.x + ox} ${end.y + oy}`);
          }
          newEdgeRoutes.set(elkEdge.id, pathParts.join(' '));
        }
        for (const child of elkNode.children ?? []) {
          const cx = (child.x ?? 0) + ox;
          const cy = (child.y ?? 0) + oy;
          collectEdgeRoutes(child, cx, cy);
        }
      }
      collectEdgeRoutes(result, 0, 0);
      setElkEdgeRoutes(newEdgeRoutes);

      setPositions(newPositions);
      setIbdSizes(newIbdSizes);
      setLayoutPending(false);

      // Auto-fit
      if (!svgRef.current) return;
      const svgRect = svgRef.current.getBoundingClientRect();
      if (svgRect.width === 0 || svgRect.height === 0) return;
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const [id, pos] of newPositions) {
        const sz = newIbdSizes.get(id);
        if (!sz) continue;
        minX = Math.min(minX, pos.x);
        minY = Math.min(minY, pos.y);
        maxX = Math.max(maxX, pos.x + sz.w);
        maxY = Math.max(maxY, pos.y + sz.h);
      }
      const listRows = Math.min(LIST_ROWS, edges.filter((e) => needsNumber(e.children[0]?.text)).length);
      if (listRows) maxY += 24 + listRows * 18;
      const bbW = maxX - minX, bbH = maxY - minY;
      if (!isFinite(bbW) || !isFinite(bbH) || bbW <= 0 || bbH <= 0) return;
      const scale = Math.max(0.05, Math.min(
        (svgRect.width - LAYOUT_PADDING * 2) / bbW,
        (svgRect.height - LAYOUT_PADDING * 2) / bbH,
        1.5,
      ));
      setTransform({
        x: svgRect.width / 2 - (minX + bbW / 2) * scale,
        y: svgRect.height / 2 - (minY + bbH / 2) * scale,
        scale,
      });
    }).catch(() => { if (!cancelled) setLayoutPending(false); });

    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleKey, sizesKey, edgesKey, layoutTrigger, effectiveViewMode, viewType]);

  const fitToWindow = useCallback(() => {
    setPositionOverrides(new Map());
    setLayoutTrigger((n) => n + 1);
  }, [setPositionOverrides]);

  const handleExport = useCallback(async (format: 'png' | 'svg') => {
    if (!svgRef.current) return;
    setExporting(format);
    setShowExportMenu(false);
    try {
      const fname = generateExportFilename(projectName, fileName, viewType || 'general', format);
      if (format === 'svg') {
        const svgStr = exportSvgString(svgRef.current);
        downloadFile(svgStr, fname, 'image/svg+xml');
      } else {
        const blob = await exportPngBlob(svgRef.current, window.devicePixelRatio * 2);
        downloadFile(blob, fname);
      }
    } catch (err) {
      console.error('[DiagramViewer] Export failed:', err);
    } finally {
      setExporting(null);
    }
  }, [projectName, fileName, viewType]);

  const nodePos = useCallback((id: string) => positionOverrides.get(id) ?? positions.get(id) ?? { x: 0, y: 0 }, [positionOverrides, positions]);
  const nodeSz = useCallback((id: string) => {
    const ibd = layoutSizes.get(id);
    if (ibd) return ibd;
    const n = nodeMap.get(id);
    return n ? effectiveSize(n) : { w: 160, h: 60 };
  }, [layoutSizes, nodeMap, effectiveSize]);

  const nodeCenter = useCallback((id: string): { x: number; y: number } => {
    const pos = nodePos(id);
    const sz = nodeSz(id);
    return { x: pos.x + sz.w / 2, y: pos.y + sz.h / 2 };
  }, [nodePos, nodeSz]);

  const rectOfNode = (id: string): Rect => {
    const p = nodePos(id);
    const s = nodeSz(id);
    return { x: p.x, y: p.y, w: s.w, h: s.h };
  };

  const focusIds = [hoveredNodeId, selectedNodeId].filter(Boolean).join('|');
  const drawnEdges = useMemo(() => {
    const focus = new Set(focusIds.split('|'));
    const extra = boxRelations ? shownEdges.filter((e) =>
      BOXED_RELATIONS.has(e.cssClasses?.[0] ?? '') && (focus.has(e.sourceId) || focus.has(e.targetId))) : [];
    return extra.length ? [...edges, ...extra] : edges;
  }, [edges, shownEdges, boxRelations, focusIds]);

  // Index parallel edges: edges sharing the same node pair get spread apart via curves
  const CURVE_SPACING = 30; // perpendicular offset between parallel edges
  const edgeCurveOffset = useMemo(() => {
    const pairMap = new Map<string, string[]>();
    for (const e of drawnEdges) {
      if (e.cssClasses?.[0] === 'composition' || e.cssClasses?.[0] === 'noncomposite') continue;
      const a = e.sourceId < e.targetId ? e.sourceId : e.targetId;
      const b = e.sourceId < e.targetId ? e.targetId : e.sourceId;
      const key = `${a}|${b}`;
      const arr = pairMap.get(key) ?? [];
      arr.push(e.id);
      pairMap.set(key, arr);
    }
    const offsets = new Map<string, number>();
    for (const [, ids] of pairMap) {
      if (ids.length === 1) { offsets.set(ids[0], 0); continue; }
      for (let i = 0; i < ids.length; i++) {
        // Center the fan: offsets are ..., -1, 0, 1, ... multiplied by spacing.
        // The side is measured from the edge's own direction, so an edge running
        // the other way is mirrored here or both would draw the same curve.
        const reversed = drawnEdges.find(e => e.id === ids[i])!.sourceId > drawnEdges.find(e => e.id === ids[i])!.targetId;
        offsets.set(ids[i], (reversed ? -1 : 1) * (i - (ids.length - 1) / 2) * CURVE_SPACING);
      }
    }
    return offsets;
  }, [drawnEdges]);

  // ── Orthogonal edge routing for nested mode ──────────────────────────
  // Cached ancestor/descendant lookups — computed once per layout, not per edge
  const ancestorCache = useMemo(() => {
    const cache = new Map<string, Set<string>>();
    function get(id: string): Set<string> {
      const cached = cache.get(id);
      if (cached) return cached;
      const anc = new Set<string>();
      let cur = parentOf.get(id);
      while (cur) { anc.add(cur); cur = parentOf.get(cur); }
      cache.set(id, anc);
      return anc;
    }
    return get;
  }, [parentOf]);
  const ancestorsOf = ancestorCache;

  const descendantCache = useMemo(() => {
    const cache = new Map<string, Set<string>>();
    function get(id: string): Set<string> {
      const cached = cache.get(id);
      if (cached) return cached;
      const desc = new Set<string>();
      const stack = [...(childrenOf.get(id) ?? [])];
      while (stack.length > 0) {
        const c = stack.pop()!;
        desc.add(c);
        for (const gc of childrenOf.get(c) ?? []) stack.push(gc);
      }
      cache.set(id, desc);
      return desc;
    }
    return get;
  }, [childrenOf]);
  const descendantsOf = descendantCache;

  // ── Edge routing (nested mode) ────────────────────────────────────────
  // Routes and attachment points come from orthogonalRouting.ts. Edges are
  // routed in model order; each route sees the ones before it, so two edges
  // prefer different channels instead of running on top of each other.
  const routedEdgePaths = useMemo(() => {
    const cache = new Map<string, { x: number; y: number }[]>();
    if (effectiveViewMode === 'tree') return cache;
    // Port/pin squares sit on a box border: the box itself is the obstacle.
    const obstacleNodes: ObstacleNode[] = nodes
      .filter(n => visibleNodeIds.has(n.id))
      .map(n => ({ id: n.id, rect: rectOfNode(n.id), skip: vcfg.pinCssClasses.has(n.cssClasses?.[0] ?? '') }));
    const placed: Segment[] = [];
    const spreadable: RoutedEdge[] = [];
    const routable = drawnEdges.filter(e => {
      const k = e.cssClasses?.[0];
      if (k === 'flow' || k === 'succession' || k === 'transition') return !elkEdgeRoutes.has(e.id);
      return k !== 'composition' && k !== 'noncomposite';
    });
    const obstaclesOf = (e: SEdge) => selectObstacles(obstacleNodes, e.sourceId, e.targetId, ancestorsOf, descendantsOf);
    const pairOf = (e: SEdge) => [e.sourceId, e.targetId].sort().join('|');
    // A bundle is fanned only while all its curves stay clear of other boxes;
    // otherwise every edge of the pair is routed around them.
    const blockedPairs = new Set<string>();
    for (const e of routable) {
      const offset = edgeCurveOffset.get(e.id) ?? 0;
      if (offset === 0) continue;
      if (curveHits(fanCurve(rectOfNode(e.sourceId), rectOfNode(e.targetId), offset), obstaclesOf(e))) blockedPairs.add(pairOf(e));
    }
    for (const e of routable) {
      // Fanned curves are built in edgePath and take no part in sharing
      // channels or sides, so they get no route here.
      if ((edgeCurveOffset.get(e.id) ?? 0) !== 0 && !blockedPairs.has(pairOf(e))) continue;
      const srcRect = rectOfNode(e.sourceId);
      const tgtRect = rectOfNode(e.targetId);
      const obstacles = obstaclesOf(e);
      const path = routeOrthogonal(srcRect, tgtRect, obstacles, placed);
      cache.set(e.id, path);
      placed.push(...segmentsOf(path));
      spreadable.push({ id: e.id, srcId: e.sourceId, tgtId: e.targetId, srcRect, tgtRect, path });
    }
    const spread = spreadAttachments(spreadable);
    const byId = new Map(routable.map(e => [e.id, e]));
    // Sliding an end along its side must not push the line into a box.
    for (const r of spreadable) {
      const boxes = obstaclesOf(byId.get(r.id)!);
      if (countHits(spread.get(r.id)!, boxes, 0) > countHits(r.path, boxes, 0)) spread.set(r.id, r.path);
    }
    const nudged = nudgeOverlaps(
      spreadable.map(r => ({ ...r, path: spread.get(r.id)! })),
      id => obstaclesOf(byId.get(id)!),
    );
    for (const [id, path] of nudged) cache.set(id, path);
    return cache;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawnEdges, effectiveViewMode, positionsKey, elkEdgeRoutes]);

  const edgePath = (edge: SEdge): string => {
    // Use ELK-computed route in tree mode if available
    const elkRoute = elkEdgeRoutes.get(edge.id);
    if (elkRoute) return elkRoute;

    const offset = edgeCurveOffset.get(edge.id) ?? 0;

    // Parallel edges have a route only when their fanned curves would cross a box.
    const routed = routedEdgePaths.get(edge.id);
    if (routed && routed.length >= 2) {
      const parts = [`M ${routed[0].x} ${routed[0].y}`];
      for (let i = 1; i < routed.length; i++) {
        parts.push(`L ${routed[i].x} ${routed[i].y}`);
      }
      return parts.join(' ');
    }

    const src = nodeCenter(edge.sourceId);
    const tgt = nodeCenter(edge.targetId);

    if (offset === 0) {
      // Single edge between this pair — straight line
      const { from: srcPt, to: tgtPt } = fanCurve(rectOfNode(edge.sourceId), rectOfNode(edge.targetId), 0);
      return `M ${srcPt.x} ${srcPt.y} L ${tgtPt.x} ${tgtPt.y}`;
    }

    // Curved edge of a parallel bundle
    const { from, ctrl, to } = fanCurve(rectOfNode(edge.sourceId), rectOfNode(edge.targetId), offset);
    return `M ${from.x} ${from.y} Q ${ctrl.x} ${ctrl.y} ${to.x} ${to.y}`;
  };

  /**
   * Compute a point along an edge path at parametric position t (0=source, 1=target).
   * Default t=0.5 returns the midpoint. Used for spreading overlapping labels.
   */
  const edgeLabelPoint = (edge: SEdge, t = 0.5) => {
    // Helper: find point at fraction t of total path length, avoiding nodes
    const pointOnPath = (points: { x: number; y: number }[]) => {
      // Compute cumulative lengths
      const cumLen = [0];
      for (let i = 1; i < points.length; i++) {
        cumLen.push(cumLen[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y));
      }
      const totalLen = cumLen[cumLen.length - 1];
      if (totalLen === 0) return { x: points[0].x, y: points[0].y };

      // Find the point at t along the total length
      const targetLen = t * totalLen;
      for (let i = 1; i < points.length; i++) {
        if (cumLen[i] >= targetLen) {
          const segLen = cumLen[i] - cumLen[i - 1];
          const segT = segLen > 0 ? (targetLen - cumLen[i - 1]) / segLen : 0;
          return {
            x: points[i - 1].x + segT * (points[i].x - points[i - 1].x),
            y: points[i - 1].y + segT * (points[i].y - points[i - 1].y),
          };
        }
      }
      return { x: points[points.length - 1].x, y: points[points.length - 1].y };
    };

    // Use ELK-computed route if available (works for internal container edges)
    const elkRoute = elkEdgeRoutes.get(edge.id);
    if (elkRoute) {
      const points: { x: number; y: number }[] = [];
      const parts = elkRoute.split(/\s+/);
      for (let i = 0; i < parts.length; i++) {
        if ((parts[i] === 'M' || parts[i] === 'L') && i + 2 < parts.length) {
          points.push({ x: parseFloat(parts[i + 1]), y: parseFloat(parts[i + 2]) });
          i += 2;
        }
      }
      if (points.length >= 2) return pointOnPath(points);
    }

    const offset = edgeCurveOffset.get(edge.id) ?? 0;

    // Mirror edgePath: the route when there is one, else the curve.
    const routed = routedEdgePaths.get(edge.id);
    if (routed && routed.length >= 2) {
      return pointOnPath(routed);
    }

    // Straight or curved edge — interpolate between source and target
    const src = nodeCenter(edge.sourceId);
    const tgt = nodeCenter(edge.targetId);
    if (offset === 0) {
      return { x: src.x + t * (tgt.x - src.x), y: src.y + t * (tgt.y - src.y) };
    }
    // Quadratic bezier at parameter t: P = (1-t)^2*P0 + 2(1-t)t*CP + t^2*P2
    const dx = tgt.x - src.x;
    const dy = tgt.y - src.y;
    const len = Math.sqrt(dx * dx + dy * dy) || 1;
    const px = -dy / len;
    const py = dx / len;
    const cpx = (src.x + tgt.x) / 2 + px * offset;
    const cpy = (src.y + tgt.y) / 2 + py * offset;
    const u = 1 - t;
    return {
      x: u * u * src.x + 2 * u * t * cpx + t * t * tgt.x,
      y: u * u * src.y + 2 * u * t * cpy + t * t * tgt.y,
    };
  };

  // Backward-compatible alias
  const edgeCenter = (edge: SEdge) => edgeLabelPoint(edge, 0.5);

  const clearSelection = useCallback(() => {
    if (multiSelectedNodeIds.size > 0) setMultiSelectedNodeIds(new Set());
    setInternalSelectedNodeId(null);
    setInternalSelectedEdgeId(null);
    if (onSelectedNodeChange) onSelectedNodeChange(null);
    if (onSelectedEdgeChange) onSelectedEdgeChange(null);
  }, [multiSelectedNodeIds.size, onSelectedNodeChange, onSelectedEdgeChange]);

  const onNodeClick = useCallback((e: React.MouseEvent, node: SNode) => {
    e.stopPropagation();
    if (e.ctrlKey || e.metaKey) {
      // Ctrl/Cmd+click: toggle node in/out of multi-selection
      setMultiSelectedNodeIds(prev => {
        const next = new Set(prev);
        if (next.has(node.id)) next.delete(node.id); else next.add(node.id);
        return next;
      });
      return;
    }
    if (multiSelectedNodeIds.size > 0) setMultiSelectedNodeIds(new Set());
    setInternalSelectedNodeId(node.id);
    setInternalSelectedEdgeId(null);
    if (onSelectedNodeChange) onSelectedNodeChange(node.id);
    if (onSelectedEdgeChange) onSelectedEdgeChange(null);
  }, [onSelectedNodeChange, onSelectedEdgeChange, multiSelectedNodeIds.size]);

  const onEdgeClick = useCallback((e: React.MouseEvent, edge: SEdge) => {
    e.stopPropagation();
    if (multiSelectedNodeIds.size > 0) setMultiSelectedNodeIds(new Set());
    setInternalSelectedEdgeId(edge.id);
    setInternalSelectedNodeId(null);
    if (onSelectedEdgeChange) onSelectedEdgeChange(edge.id);
    if (onSelectedNodeChange) onSelectedNodeChange(null);
  }, [onSelectedEdgeChange, onSelectedNodeChange, multiSelectedNodeIds.size]);

  const screenToDiagram = useCallback((clientX: number, clientY: number) => {
    const t = transformRef.current;
    return { x: (clientX - t.x) / t.scale, y: (clientY - t.y) / t.scale };
  }, []);

  // A press is a click until the pointer travels this far (screen px); from then on it is a drag
  const DRAG_THRESHOLD = 4;
  const pressAt = useRef({ x: 0, y: 0 });
  const dragged = useRef(false);

  const onSvgMouseDown = (e: React.MouseEvent) => {
    setContextMenu(null);
    // Only handle left mouse button for drag/selection
    if (e.button !== 0) return;
    pressAt.current = { x: e.clientX, y: e.clientY };
    dragged.current = false;
    if (e.shiftKey) {
      // Shift+drag: start rubber-band selection
      const svg = svgRef.current;
      if (!svg) return;
      const bounds = svg.getBoundingClientRect();
      selectionBoundsRef.current = bounds;
      const pt = screenToDiagram(e.clientX - bounds.left, e.clientY - bounds.top);
      selecting.current = true;
      const selRect = { x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y };
      selectionRectRef.current = selRect;
      setSelectionRect(selRect);
      return;
    }
    dragging.current = true;
    dragStart.current = { x: e.clientX - transform.x, y: e.clientY - transform.y };
  };
  const onSvgMouseMove = (e: React.MouseEvent) => {
    if ((selecting.current || dragging.current) && !dragged.current) {
      if (Math.hypot(e.clientX - pressAt.current.x, e.clientY - pressAt.current.y) < DRAG_THRESHOLD) return;
      dragged.current = true;
    }
    if (selecting.current) {
      const bounds = selectionBoundsRef.current;
      if (!bounds) return;
      const pt = screenToDiagram(e.clientX - bounds.left, e.clientY - bounds.top);
      setSelectionRect(prev => {
        if (!prev) return null;
        const next = { ...prev, x2: pt.x, y2: pt.y };
        selectionRectRef.current = next;
        return next;
      });
      return;
    }
    if (!dragging.current) return;
    setTransform((t) => ({ ...t, x: e.clientX - dragStart.current.x, y: e.clientY - dragStart.current.y }));
  };
  const onSvgMouseUp = (e: React.MouseEvent) => {
    if (selecting.current) {
      selecting.current = false;
      selectionBoundsRef.current = null;
      const finalRect = selectionRectRef.current;
      if (finalRect) {
        const sel = normalizeRect(finalRect);
        // Only count as selection if dragged a meaningful distance
        if (sel.w > 5 || sel.h > 5) {
          const hitNodeIds = new Set<string>();
          for (const node of nodes) {
            const pos = nodePos(node.id);
            const sz = nodeSz(node.id);
            if (rectsIntersect(sel.x, sel.y, sel.w, sel.h, pos.x, pos.y, sz.w, sz.h)) {
              hitNodeIds.add(node.id);
            }
          }
          setMultiSelectedNodeIds(hitNodeIds);
          setInternalSelectedNodeId(null);
          setInternalSelectedEdgeId(null);
          if (onSelectedNodeChange) onSelectedNodeChange(null);
          if (onSelectedEdgeChange) onSelectedEdgeChange(null);
        }
      }
      selectionRectRef.current = null;
      setSelectionRect(null);
      return;
    }
    if (dragging.current) {
      dragging.current = false;
      // A plain click clears the selection; dragging the view keeps it
      if (e.type === 'mouseup' && !dragged.current) clearSelection();
    }
  };
  const onWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const delta = e.deltaY > 0 ? 0.9 : 1.1;
    setTransform((t) => ({ ...t, scale: Math.max(0.1, Math.min(5, t.scale * delta)) }));
  };

  // ── Touch support (mobile: single-finger pan, two-finger pinch zoom) ──────
  const touchRef = useRef<{ startTouches: { x: number; y: number }[]; startTransform: typeof transform } | null>(null);
  const onTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 1) {
      // Single finger — pan
      dragging.current = true;
      dragStart.current = { x: e.touches[0].clientX - transform.x, y: e.touches[0].clientY - transform.y };
      touchRef.current = null;
    } else if (e.touches.length === 2) {
      // Two fingers — pinch zoom
      e.preventDefault();
      dragging.current = false;
      touchRef.current = {
        startTouches: [
          { x: e.touches[0].clientX, y: e.touches[0].clientY },
          { x: e.touches[1].clientX, y: e.touches[1].clientY },
        ],
        startTransform: { ...transform },
      };
    }
  };
  const onTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length === 1 && dragging.current) {
      // Single finger pan
      const t = e.touches[0];
      setTransform((prev) => ({ ...prev, x: t.clientX - dragStart.current.x, y: t.clientY - dragStart.current.y }));
    } else if (e.touches.length === 2 && touchRef.current) {
      // Pinch zoom
      e.preventDefault();
      const { startTouches, startTransform } = touchRef.current;
      const curDist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY,
      );
      const startDist = Math.hypot(
        startTouches[0].x - startTouches[1].x,
        startTouches[0].y - startTouches[1].y,
      );
      if (startDist < 1) return;
      const ratio = curDist / startDist;
      const newScale = Math.max(0.1, Math.min(5, startTransform.scale * ratio));
      // Zoom toward the midpoint between the two fingers
      const svg = svgRef.current;
      if (!svg) return;
      const bounds = svg.getBoundingClientRect();
      const midX = (e.touches[0].clientX + e.touches[1].clientX) / 2 - bounds.left;
      const midY = (e.touches[0].clientY + e.touches[1].clientY) / 2 - bounds.top;
      const scaleChange = newScale / startTransform.scale;
      setTransform({
        x: midX - (midX - startTransform.x) * scaleChange,
        y: midY - (midY - startTransform.y) * scaleChange,
        scale: newScale,
      });
    }
  };
  const onTouchEnd = () => {
    dragging.current = false;
    touchRef.current = null;
  };

  // Depth of each node in the composition tree (for render ordering)
  const nodeDepth = useMemo(() => {
    const depth = new Map<string, number>();
    for (const node of nodes) {
      if (!parentOf.has(node.id)) depth.set(node.id, 0);
    }
    const queue = [...depth.keys()];
    while (queue.length > 0) {
      const id = queue.shift()!;
      const d = depth.get(id)!;
      for (const childId of childrenOf.get(id) ?? []) {
        if (!depth.has(childId)) { depth.set(childId, d + 1); queue.push(childId); }
      }
    }
    return depth;
  }, [nodes, parentOf, childrenOf]);

  const isEmpty = !model || allNodes.length === 0;
  const emptyHint = (() => {
    if (!isEmpty) return '';
    if (!model) return tr('diagram.empty_default');
    const viewHints: Record<string, string> = {
      'interconnection': tr('diagram.empty_interconnection'),
      'action-flow': tr('diagram.empty_action_flow'),
      'state-transition': tr('diagram.empty_state_transition'),
    };
    return viewHints[viewType] ?? tr('diagram.empty_generic');
  })();

  // ── Render helpers ──────────────────────────────────────────────────────────

  // Render outermost containers first so children paint on top
  const renderNodes = [...nodes]
    .filter(n => visibleNodeIds.has(n.id))
    .sort((a, b) => (nodeDepth.get(a.id) ?? 0) - (nodeDepth.get(b.id) ?? 0));

  // In nested mode, hide composition edges (rendered as nesting); in tree mode, show all
  // Also filter out edges whose endpoints don't have positions yet (prevents stale rendering)
  // In a general or interconnection tree only the product structure is drawn; the other
  // relations of an element show while it is hovered or selected (or all, on the button).
  const treeStructureOnly = effectiveViewMode === 'tree' && !showRelations
    && (viewType === 'general' || viewType === 'interconnection');
  const inTree = (e: SEdge) => !treeStructureOnly || TREE_STRUCTURE.has(e.cssClasses?.[0] ?? '')
    || e.sourceId === hoveredNodeId || e.targetId === hoveredNodeId
    || e.sourceId === selectedNodeId || e.targetId === selectedNodeId || e.id === selectedEdgeId;
  const renderEdges = (effectiveViewMode === 'tree'
    ? drawnEdges.filter(e => inTree(e) && visibleNodeIds.has(e.sourceId) && visibleNodeIds.has(e.targetId))
    : drawnEdges.filter(e =>
        e.cssClasses?.[0] !== 'composition' && e.cssClasses?.[0] !== 'noncomposite' &&
        visibleNodeIds.has(e.sourceId) &&
        visibleNodeIds.has(e.targetId),
      )
  ).filter(e => {
    // Only render edges where both endpoints have real layout positions
    const hasPos = (id: string) => positions.has(id) || positionOverrides.has(id);
    if (!hasPos(e.sourceId) || !hasPos(e.targetId)) return false;
    // Skip edges where source and target overlap at origin (fallback position)
    const sp = nodePos(e.sourceId);
    const tp = nodePos(e.targetId);
    if (sp.x === 0 && sp.y === 0 && tp.x === 0 && tp.y === 0) return false;

    // Skip edges whose routed path extends too far beyond both endpoint nodes
    const routed = routedEdgePaths.get(e.id);
    if (routed && routed.length >= 2) {
      const ss = nodeSz(e.sourceId);
      const ts = nodeSz(e.targetId);
      // Bounding box of both endpoint nodes (with generous margin)
      const margin = 150;
      const minX = Math.min(sp.x, tp.x) - margin;
      const maxX = Math.max(sp.x + ss.w, tp.x + ts.w) + margin;
      const minY = Math.min(sp.y, tp.y) - margin;
      const maxY = Math.max(sp.y + ss.h, tp.y + ts.h) + margin;
      // Check if any route point is way outside this box
      const outOfBounds = routed.some(pt => pt.x < minX - 200 || pt.x > maxX + 200 || pt.y < minY - 200 || pt.y > maxY + 200);
      if (outOfBounds) return false;
    }
    return true;
  });

  // ── Numbered connections ─────────────────────────────────────────────
  const numbered = renderEdges
    .filter((e) => needsNumber(e.children[0]?.text))
    .map((e, i) => ({ id: e.id, n: i + 1, text: e.children[0]!.text as string }));
  const numberOf = new Map(numbered.map((e) => [e.id, e.n]));
  const badges = placeBadges(renderEdges.filter((e) => numberOf.has(e.id)).map((e) => ({
    id: e.id, route: Array.from({ length: 41 }, (_, i) => edgeLabelPoint(e, i / 40)),
  })));
  // What stands out: the connection under the pointer or picked, or those of the element
  // under the pointer. Nothing is dimmed when that is no connection at all.
  const focusEdge = hoveredEdgeId ?? selectedEdgeId;
  const litEdges = new Set(renderEdges.filter((e) => focusEdge
    ? e.id === focusEdge
    : hoveredNodeId !== null && (e.sourceId === hoveredNodeId || e.targetId === hoveredNodeId)).map((e) => e.id));
  const dimmed = (id: string) => litEdges.size > 0 && !litEdges.has(id);
  // The list sits under the lowest box, in as many columns as keep it short.
  const listAt = (() => {
    let x = Infinity, y = -Infinity;
    for (const n of renderNodes) {
      const r = rectOfNode(n.id);
      x = Math.min(x, r.x);
      y = Math.max(y, r.y + r.h);
    }
    return { x, y: y + 24 };
  })();
  const listColumns = Math.ceil(numbered.length / LIST_ROWS);
  const listColumnW = Math.max(0, ...numbered.map((e) => textWidth(e.text))) + 48;

  // ── Candidate-based edge label placement with collision avoidance ────
  // For each edge: compute anchor, tangent/normal, then greedily place
  // labels using perpendicular offset candidates. Avoids other labels AND nodes.
  const labelPositions = useMemo(() => {
    // Label-vs-label collision avoidance only. No node obstacles —
    // labels must stay close to their edge lines.

    // Build label inputs: anchor + direction per edge
    const inputs: EdgeLabelInput[] = [];
    for (const edge of renderEdges) {
      const label = edge.children[0];
      if (!label?.text || needsNumber(label.text)) continue;

      const anchor = edgeLabelPoint(edge, 0.5);
      if (!anchor) continue;

      // Compute tangent & normal at midpoint, depending on edge path type
      let dir: { tangent: { x: number; y: number }; normal: { x: number; y: number } };

      const elkRoute = elkEdgeRoutes.get(edge.id);
      const routed = routedEdgePaths.get(edge.id);

      if (elkRoute) {
        // Parse ELK path into points
        const points: { x: number; y: number }[] = [];
        const parts = elkRoute.split(/\s+/);
        for (let i = 0; i < parts.length; i++) {
          if ((parts[i] === 'M' || parts[i] === 'L') && i + 2 < parts.length) {
            points.push({ x: parseFloat(parts[i + 1]), y: parseFloat(parts[i + 2]) });
            i += 2;
          }
        }
        dir = points.length >= 2
          ? pathDirectionAt(points, 0.5)
          : { tangent: { x: 1, y: 0 }, normal: { x: 0, y: -1 } };
      } else if (routed && routed.length >= 2) {
        dir = pathDirectionAt(routed, 0.5);
      } else {
        const src = nodeCenter(edge.sourceId);
        const tgt = nodeCenter(edge.targetId);
        const offset = edgeCurveOffset.get(edge.id) ?? 0;
        if (offset === 0) {
          dir = lineDirection(src, tgt);
        } else {
          const dx = tgt.x - src.x;
          const dy = tgt.y - src.y;
          const len = Math.sqrt(dx * dx + dy * dy) || 1;
          const px = -dy / len;
          const py = dx / len;
          const cpx = (src.x + tgt.x) / 2 + px * offset;
          const cpy = (src.y + tgt.y) / 2 + py * offset;
          dir = bezierDirection(src, { x: cpx, y: cpy }, tgt, 0.5);
        }
      }

      // The label stays clear of every box it does not live in, and of the
      // title strip of those it does.
      const around = new Set([...ancestorsOf(edge.sourceId), ...ancestorsOf(edge.targetId)]);
      const obstacles = nodes.filter(n => visibleNodeIds.has(n.id)).map(n => {
        const rect = rectOfNode(n.id);
        return around.has(n.id) ? { ...rect, h: Math.min(rect.h, LABEL_TITLE_H) } : rect;
      });
      const route = elkRoute ? routePoints(elkRoute) : routed;
      const others = route && route.length >= 2
        ? LABEL_SPOTS.map(t => ({ anchor: edgeLabelPoint(edge, t), ...pathDirectionAt(route, t) }))
        : undefined;

      inputs.push({ id: edge.id, text: label.text, anchor, ...dir, obstacles, others });
    }

    // Run greedy candidate-based placement
    const placed = placeEdgeLabels(inputs);
    const positions = new Map<string, { x: number; y: number; lines?: string[] }>();
    for (const p of placed) positions.set(p.id, { x: p.x, y: p.y, lines: p.lines });
    return positions;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [renderEdges, elkEdgeRoutes, routedEdgePaths, edgeCurveOffset, positionsKey]);

  return (
    <div style={{ width: '100%', height: '100%', position: 'relative' }}>
      <div style={{
        position: 'absolute', top: 8, right: 8, zIndex: 10,
        display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-end',
      }}>
        {layoutPending && (
          <div style={{
            background: '#007acc', color: '#fff', fontSize: 11, borderRadius: 3,
            padding: '2px 8px', pointerEvents: 'none',
          }}>
            {tr('diagram.laying_out')}
          </div>
        )}
        {/* View type selector */}
        <div style={{ display: 'flex', gap: 1 }}>
          {([
            { key: 'general' as ViewType, label: 'GV', title: tr('diagram.view_general_title') },
            { key: 'interconnection' as ViewType, label: 'IV', title: tr('diagram.view_interconnection_title') },
            { key: 'action-flow' as ViewType, label: 'AFV', title: tr('diagram.view_action_flow_title') },
            { key: 'state-transition' as ViewType, label: 'STV', title: tr('diagram.view_state_transition_title') },
            { key: 'sequence' as ViewType, label: 'SEQ', title: tr('diagram.view_sequence_title') },
            { key: 'grid' as ViewType, label: 'GRD', title: tr('diagram.view_grid_title') },
            { key: 'browser' as ViewType, label: 'BRW', title: tr('diagram.view_browser_title') },
            { key: 'geometry' as ViewType, label: 'GEO', title: tr('diagram.view_geometry_title') },
          ]).map(({ key, label, title }) => {
            const active = viewType === key;
            return (
              <button
                key={key}
                onClick={() => { if (onViewTypeChange && key !== viewType) onViewTypeChange(key); }}
                title={title}
                style={{
                  background: active ? t.statusBar : t.bgSecondary,
                  border: '1px solid', borderColor: active ? t.statusBar : t.btnBorder,
                  color: active ? '#fff' : t.text,
                  fontSize: 10, borderRadius: 3, padding: '3px 6px', cursor: 'pointer',
                  fontWeight: active ? 700 : 400, letterSpacing: 0.5,
                }}
                onMouseEnter={e => { if (!active) e.currentTarget.style.background = t.btnBgHover; }}
                onMouseLeave={e => { if (!active) e.currentTarget.style.background = t.bgSecondary; }}
              >
                {label}
              </button>
            );
          })}
        </div>
        {/* Layout mode selector */}
        {<>
          <span style={{ color: t.textDim, fontSize: 10 }}>|</span>
          <div style={{ display: 'flex', gap: 2 }}>
            {(['nested', 'tree'] as const).map(mode => {
              const active = effectiveViewMode === mode;
              return (
                <button
                  key={mode}
                  onClick={() => {
                    if (onViewModeChange && mode !== viewMode) {
                      setPositionOverrides(new Map());
                      onViewModeChange(mode);
                    }
                  }}
                  title={mode === 'nested' ? tr('diagram.mode_nested_title') : tr('diagram.mode_tree_title')}
                  style={{
                    background: active ? t.statusBar : t.bgSecondary,
                    border: '1px solid', borderColor: active ? t.statusBar : t.btnBorder,
                    color: active ? '#fff' : t.text,
                    fontSize: 11, borderRadius: 3, padding: '3px 8px', cursor: 'pointer',
                    fontWeight: active ? 600 : 400,
                  }}
                  onMouseEnter={e => { if (!active) { e.currentTarget.style.background = t.btnBgHover; } }}
                  onMouseLeave={e => { if (!active) { e.currentTarget.style.background = t.bgSecondary; } }}
                >
                  {mode === 'nested' ? tr('diagram.mode_nested_label') : tr('diagram.mode_tree_label')}
                </button>
              );
            })}
          </div>
        </>}
        {(effectiveViewMode === 'nested' ? hasBoxedRelations : viewType === 'general' || viewType === 'interconnection') && (
          <button
            onClick={() => setShowRelations(v => !v)}
            title={tr(effectiveViewMode === 'tree'
              ? (showRelations ? 'diagram.relation_lines_tree_hide_title' : 'diagram.relation_lines_tree_show_title')
              : (showRelations ? 'diagram.relation_lines_hide_title' : 'diagram.relation_lines_show_title'))}
            style={{
              background: showRelations ? t.statusBar : t.bgSecondary,
              border: '1px solid', borderColor: showRelations ? t.statusBar : t.btnBorder,
              color: showRelations ? '#fff' : t.text,
              fontSize: 11, borderRadius: 3, padding: '3px 8px', cursor: 'pointer',
              fontWeight: showRelations ? 700 : 400,
            }}
          >
            {tr('diagram.relation_lines')}
          </button>
        )}
        {effectiveViewMode === 'nested' && hasTypeEdges && (
          <button
            onClick={() => setShowTypeEdges(v => !v)}
            title={showTypeEdges ? tr('diagram.type_links_hide_title') : tr('diagram.type_links_show_title')}
            style={{
              background: showTypeEdges ? t.statusBar : t.bgSecondary,
              border: '1px solid', borderColor: showTypeEdges ? t.statusBar : t.btnBorder,
              color: showTypeEdges ? '#fff' : t.text,
              fontSize: 11, borderRadius: 3, padding: '3px 8px', cursor: 'pointer',
              fontWeight: showTypeEdges ? 700 : 400,
            }}
            onMouseEnter={e => { if (!showTypeEdges) e.currentTarget.style.background = t.btnBgHover; }}
            onMouseLeave={e => { if (!showTypeEdges) e.currentTarget.style.background = t.bgSecondary; }}
          >
            {tr('diagram.type_links')}
          </button>
        )}
        {onShowInheritedChange && (
          <button
            onClick={() => onShowInheritedChange(!showInherited)}
            title={showInherited ? tr('diagram.inherited_hide_title') : tr('diagram.inherited_show_title')}
            style={{
              background: showInherited ? t.statusBar : t.bgSecondary,
              border: '1px solid', borderColor: showInherited ? t.statusBar : t.btnBorder,
              color: showInherited ? '#fff' : t.text,
              fontSize: 10, borderRadius: 3, padding: '3px 6px', cursor: 'pointer',
              fontWeight: showInherited ? 700 : 400,
            }}
            onMouseEnter={e => { if (!showInherited) e.currentTarget.style.background = t.btnBgHover; }}
            onMouseLeave={e => { if (!showInherited) e.currentTarget.style.background = t.bgSecondary; }}
          >
            {tr('diagram.inherited')}
          </button>
        )}
        {onToggleLegend && (
          <button
            onClick={onToggleLegend}
            title={showLegend ? tr('diagram.legend_hide_title') : tr('diagram.legend_show_title')}
            style={{
              background: showLegend ? t.statusBar : t.bgSecondary,
              border: '1px solid', borderColor: showLegend ? t.statusBar : t.btnBorder,
              color: showLegend ? '#fff' : t.text,
              fontSize: 10, borderRadius: 3, padding: '3px 6px', cursor: 'pointer',
              fontWeight: showLegend ? 700 : 400,
            }}
            onMouseEnter={e => { if (!showLegend) e.currentTarget.style.background = t.btnBgHover; }}
            onMouseLeave={e => { if (!showLegend) e.currentTarget.style.background = t.bgSecondary; }}
          >
            {tr('diagram.legend')}
          </button>
        )}
        <button
          onClick={fitToWindow}
          title={tr('diagram.fit_title')}
          style={{
            background: t.bgSecondary, border: `1px solid ${t.btnBorder}`, color: t.text,
            fontSize: 11, borderRadius: 3, padding: '3px 8px', cursor: 'pointer',
            display: 'flex', alignItems: 'center', gap: 4,
          }}
          onMouseEnter={e => { e.currentTarget.style.background = t.statusBar; e.currentTarget.style.borderColor = t.statusBar; e.currentTarget.style.color = '#fff'; }}
          onMouseLeave={e => { e.currentTarget.style.background = t.bgSecondary; e.currentTarget.style.borderColor = t.btnBorder; e.currentTarget.style.color = t.text; }}
        >
          {tr('diagram.fit_label')}
        </button>
        <button
          onClick={() => setTransform((t) => ({ ...t, scale: Math.min(5, t.scale * 1.3) }))}
          title={tr('diagram.zoom_in_title')}
          style={{
            background: t.bgSecondary, border: `1px solid ${t.btnBorder}`, color: t.text,
            fontSize: 14, borderRadius: 3, padding: '3px 8px', cursor: 'pointer', lineHeight: 1,
          }}
          onMouseEnter={e => { e.currentTarget.style.background = t.statusBar; e.currentTarget.style.color = '#fff'; }}
          onMouseLeave={e => { e.currentTarget.style.background = t.bgSecondary; e.currentTarget.style.color = t.text; }}
        >+</button>
        <button
          onClick={() => setTransform((t) => ({ ...t, scale: Math.max(0.1, t.scale * 0.7) }))}
          title={tr('diagram.zoom_out_title')}
          style={{
            background: t.bgSecondary, border: `1px solid ${t.btnBorder}`, color: t.text,
            fontSize: 14, borderRadius: 3, padding: '3px 8px', cursor: 'pointer', lineHeight: 1,
          }}
          onMouseEnter={e => { e.currentTarget.style.background = t.statusBar; e.currentTarget.style.color = '#fff'; }}
          onMouseLeave={e => { e.currentTarget.style.background = t.bgSecondary; e.currentTarget.style.color = t.text; }}
        >−</button>
        {onResetView && (
          <button
            onClick={() => { onResetView(); setTimeout(fitToWindow, 100); }}
            title={tr('diagram.default_title')}
            style={{
              background: t.bgSecondary, border: `1px solid ${t.btnBorder}`, color: t.text,
              fontSize: 11, borderRadius: 3, padding: '3px 8px', cursor: 'pointer',
              display: 'flex', alignItems: 'center', gap: 4,
            }}
            onMouseEnter={e => { e.currentTarget.style.background = t.statusBar; e.currentTarget.style.borderColor = t.statusBar; e.currentTarget.style.color = '#fff'; }}
            onMouseLeave={e => { e.currentTarget.style.background = t.bgSecondary; e.currentTarget.style.borderColor = t.btnBorder; e.currentTarget.style.color = t.text; }}
          >
            {tr('diagram.default_label')}
          </button>
        )}
        <span style={{ color: t.textDim, fontSize: 10 }}>|</span>
        <div style={{ position: 'relative' }}>
          <button
            onClick={() => setShowExportMenu(!showExportMenu)}
            disabled={isEmpty || exporting !== null}
            title={tr('diagram.export_title')}
            style={{
              background: t.bgSecondary, border: `1px solid ${t.btnBorder}`, color: isEmpty ? t.textDim : t.text,
              fontSize: 11, borderRadius: 3, padding: '3px 8px', cursor: isEmpty ? 'not-allowed' : 'pointer',
              display: 'flex', alignItems: 'center', gap: 4, opacity: isEmpty ? 0.5 : 1,
            }}
            onMouseEnter={e => { if (!isEmpty) { e.currentTarget.style.background = t.statusBar; e.currentTarget.style.borderColor = t.statusBar; e.currentTarget.style.color = '#fff'; } }}
            onMouseLeave={e => { e.currentTarget.style.background = t.bgSecondary; e.currentTarget.style.borderColor = t.btnBorder; e.currentTarget.style.color = isEmpty ? t.textDim : t.text; }}
          >
            {exporting ? tr('diagram.export_progress', { format: exporting.toUpperCase() }) : tr('diagram.export_label')}
          </button>
          {showExportMenu && !isEmpty && (
            <div
              style={{
                position: 'absolute', top: '100%', right: 0, marginTop: 4,
                background: t.bg, border: `1px solid ${t.btnBorder}`, borderRadius: 4,
                boxShadow: '0 2px 8px rgba(0,0,0,0.15)', zIndex: 100, minWidth: 140,
              }}
            >
              <button
                onClick={() => handleExport('png')}
                style={{
                  display: 'block', width: '100%', padding: '6px 12px', border: 'none',
                  background: 'transparent', color: t.text, fontSize: 12, cursor: 'pointer',
                  textAlign: 'left',
                }}
                onMouseEnter={e => { e.currentTarget.style.background = t.btnBgHover; }}
                onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
              >
                {tr('diagram.export_as_png')}
              </button>
              <button
                onClick={() => handleExport('svg')}
                style={{
                  display: 'block', width: '100%', padding: '6px 12px', border: 'none',
                  background: 'transparent', color: t.text, fontSize: 12, cursor: 'pointer',
                  textAlign: 'left',
                }}
                onMouseEnter={e => { e.currentTarget.style.background = t.btnBgHover; }}
                onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
              >
                {tr('diagram.export_as_svg')}
              </button>
            </div>
          )}
        </div>
      </div>
      {/* Non-graph views: delegate to specialized renderers */}
      {viewType === 'sequence' && (
        <SequenceRenderer model={model} fitTrigger={layoutTrigger}
          onNodeSelect={onNodeSelect ? (id) => {
            const n = allNodeMap.get(id);
            const r = n?.data?.range as { start: { line: number; character: number }; end: { line: number; character: number } } | undefined;
            if (r) onNodeSelect(r);
          } : undefined}
          onEdgeSelect={onEdgeSelect ? (id) => {
            const e = model?.children.find(c => c.type === 'edge' && c.id === id);
            const r = (e as any)?.data?.range as { start: { line: number; character: number }; end: { line: number; character: number } } | undefined;
            if (r) onEdgeSelect(r);
          } : undefined}
        />
      )}
      {viewType === 'grid' && (
        <GridRenderer model={model} onNodeSelect={onNodeSelect ? (id) => {
          const n = allNodeMap.get(id);
          const r = n?.data?.range as { start: { line: number; character: number }; end: { line: number; character: number } } | undefined;
          if (r) onNodeSelect(r);
        } : undefined} />
      )}
      {viewType === 'browser' && (
        <BrowserRenderer model={model} selectedNodeId={selectedNodeId} onNodeSelect={onNodeSelect ? (id) => {
          const n = allNodeMap.get(id);
          const r = n?.data?.range as { start: { line: number; character: number }; end: { line: number; character: number } } | undefined;
          if (r) onNodeSelect(r);
        } : undefined} />
      )}
      {viewType === 'geometry' && (
        <GeometryRenderer />
      )}
      {/* Standard graph views */}
      {isEmpty && !['sequence', 'grid', 'browser', 'geometry'].includes(viewType) && (
        <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: t.textDim }}>
          <div style={{ fontSize: 12 }}>{emptyHint}</div>
        </div>
      )}
      <svg
        ref={svgRef}
        style={{ width: '100%', height: '100%', background: t.bg, userSelect: 'none', cursor: selecting.current ? 'crosshair' : dragging.current ? 'grabbing' : 'default', ...((isEmpty || ['sequence', 'grid', 'browser', 'geometry'].includes(viewType)) ? { display: 'none' } : {}) }}
        onMouseDown={onSvgMouseDown}
        onClickCapture={(e) => {
          // the click that ends a drag must not select the box under the pointer
          if (dragged.current) { e.stopPropagation(); dragged.current = false; }
        }}
        onMouseMove={onSvgMouseMove}
        onMouseUp={onSvgMouseUp}
        onMouseLeave={(e) => onSvgMouseUp(e)}
        onWheel={onWheel}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onContextMenu={(e) => {
          e.preventDefault();
          // Right-click on background with multi-selection: show batch hide menu
          if (multiSelectedNodeIds.size > 0) {
            const nIds = [...multiSelectedNodeIds];
            const eIds = [...multiSelectedEdgeIds];
            setContextMenu({ x: e.clientX, y: e.clientY, type: 'multi', id: '', label: '', nodeIds: nIds, edgeIds: eIds });
          }
        }}
      >
        <defs>
          {/* ── Subclassification: hollow triangle at general end ── */}
          <marker id="tri-spec" markerWidth="14" markerHeight="10" refX="13" refY="5" orient="auto">
            <polygon points="0 0, 12 5, 0 10" fill={t.bg} stroke="#9e9e9e" strokeWidth="1.5" />
          </marker>
          {/* ── Typing (defined by): hollow triangle on dashed line ── */}
          <marker id="tri-typeref" markerWidth="14" markerHeight="10" refX="13" refY="5" orient="auto">
            <polygon points="0 0, 12 5, 0 10" fill={t.bg} stroke="#6a7a8a" strokeWidth="1.5" />
          </marker>
          {/* ── Subsetting / ref subsetting: open arrow (>) ── */}
          <marker id="arrow-open" markerWidth="10" markerHeight="8" refX="9" refY="4" orient="auto">
            <polyline points="0 0, 9 4, 0 8" fill="none" stroke="#9e9e9e" strokeWidth="1.5" />
          </marker>
          {/* ── Redefinition: vertical bar at redefining (source) end ── */}
          <marker id="bar-redef" markerWidth="4" markerHeight="10" refX="2" refY="5" orient="auto">
            <line x1="2" y1="0" x2="2" y2="10" stroke="#9e9e9e" strokeWidth="1.5" />
          </marker>
          {/* ── Composition: filled diamond at owner end ── */}
          <marker id="diamond-comp" markerWidth="16" markerHeight="9" refX="1" refY="4.5" orient="auto">
            <polygon points="1 4.5, 7 1, 13 4.5, 7 8" fill="#9cdcfe" stroke="#9cdcfe" strokeWidth="1" />
          </marker>
          {/* ── Noncomposite (ref): open diamond at owner end ── */}
          <marker id="diamond-noncomp" markerWidth="16" markerHeight="9" refX="1" refY="4.5" orient="auto">
            <polygon points="1 4.5, 7 1, 13 4.5, 7 8" fill={t.bg} stroke="#9cdcfe" strokeWidth="1" />
          </marker>
          {/* ── Connection: open arrowhead ── */}
          <marker id="arrow-assoc" markerWidth="10" markerHeight="8" refX="9" refY="4" orient="auto">
            <polyline points="0 0, 9 4, 0 8" fill="none" stroke="#777" strokeWidth="1.5" />
          </marker>
          {/* ── Flow / transition: filled arrowhead (per spec: solid, filled) ── */}
          <marker id="arrow-flow-filled" markerWidth="10" markerHeight="8" refX="9" refY="4" orient="auto">
            <polygon points="0 0, 9 4, 0 8" fill="#4ec9b0" stroke="#4ec9b0" strokeWidth="1" />
          </marker>
          {/* ── Satisfy: open arrowhead (dashed) ── */}
          <marker id="arrow-satisfy" markerWidth="10" markerHeight="8" refX="9" refY="4" orient="auto">
            <polyline points="0 0, 9 4, 0 8" fill="none" stroke="#e06060" strokeWidth="1.5" />
          </marker>
          {/* ── Verify: open arrowhead (dashed) ── */}
          <marker id="arrow-verify" markerWidth="10" markerHeight="8" refX="9" refY="4" orient="auto">
            <polyline points="0 0, 9 4, 0 8" fill="none" stroke="#60b060" strokeWidth="1.5" />
          </marker>
          {/* ── Allocate: open arrowhead (dashed) ── */}
          <marker id="arrow-allocate" markerWidth="10" markerHeight="8" refX="9" refY="4" orient="auto">
            <polyline points="0 0, 9 4, 0 8" fill="none" stroke="#c0a060" strokeWidth="1.5" />
          </marker>
          {/* ── Message: filled arrowhead ── */}
          <marker id="arrow-message" markerWidth="10" markerHeight="8" refX="9" refY="4" orient="auto">
            <polygon points="0 0, 9 4, 0 8" fill="#c0a0e0" stroke="#c0a0e0" strokeWidth="1" />
          </marker>
          {/* ── Binding: open circle at both ends (per spec 8.2.3.13) ── */}
          <marker id="circle-bind-end" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
            <circle cx="4" cy="4" r="3" fill={t.bg} stroke="#9090c0" strokeWidth="1.5" />
          </marker>
          <marker id="circle-bind-start" markerWidth="8" markerHeight="8" refX="1" refY="4" orient="auto">
            <circle cx="4" cy="4" r="3" fill={t.bg} stroke="#9090c0" strokeWidth="1.5" />
          </marker>
        </defs>

        <g transform={`translate(${transform.x},${transform.y}) scale(${transform.scale})`}>
          {/* Nodes (rendered first so edges paint on top) */}
          {renderNodes.map((node) => {
            const cssClass = node.cssClasses?.[0] ?? 'default';
            const color = NODE_COLORS[cssClass] ?? NODE_COLORS.default;
            const kindLabel  = node.children.find((c) => c.id.endsWith('__kind'));
            const nameLabel  = node.children.find((c) => c.id.endsWith('__label'));
            const { w, h }   = nodeSz(node.id);
            const pos        = nodePos(node.id);
            const isHovered   = hoveredNodeId === node.id;
            const isSelected  = selectedNodeId === node.id || multiSelectedNodeIds.has(node.id);
            const hasChildren = (childrenOf.get(node.id)?.length ?? 0) > 0;
            const isContainer = effectiveViewMode === 'nested' && hasChildren;
            const isPkg = isPackage(cssClass);

            const rx = nodeRadius(cssClass);

            const nodeName = nameLabel?.text || node.id;
            const onNodeContextMenu = (e: React.MouseEvent) => {
              e.preventDefault();
              e.stopPropagation();
              if (multiSelectedNodeIds.has(node.id)) {
                const nIds = [...multiSelectedNodeIds];
                const eIds = [...multiSelectedEdgeIds];
                setContextMenu({ x: e.clientX, y: e.clientY, type: 'multi', id: '', label: '', nodeIds: nIds, edgeIds: eIds });
              } else {
                const nodeRange = node.data?.range as ContextMenu['range'] | undefined;
                setContextMenu({ x: e.clientX, y: e.clientY, type: 'node', id: node.id, label: nodeName, range: nodeRange });
              }
            };

            // ── SysML v2 Package: always tab-rectangle notation ──
            if (isPkg) {
              const borderColor = isSelected ? '#f0c040' : isHovered ? '#4d9ad4' : '#6a6a8a';
              const tabW = textWidth(kindLabel?.text ?? '', { italic: true }) + 12;
              const tabH = 18;

              return (
                <g
                  key={node.id} data-node-id={node.id}
                  transform={`translate(${pos.x},${pos.y})`}
                  onClick={(e) => onNodeClick(e, node)}
                  onContextMenu={onNodeContextMenu}
                  onMouseEnter={() => setHoveredNodeId(node.id)}
                  onMouseLeave={() => setHoveredNodeId(null)}
                  style={{ cursor: 'pointer' }}
                >
                  {/* Tab */}
                  <rect width={tabW} height={tabH} fill={color} fillOpacity={0.9}
                    stroke={borderColor} strokeWidth={isSelected ? 2.5 : isHovered ? 2 : 1.5} />
                  <text x={tabW / 2} y={tabH - 4} fill={svgPkgLabel} fontSize={DIAGRAM_FONT} textAnchor="middle" fontStyle="italic">
                    {kindLabel?.text}
                  </text>
                  {/* Main body below tab */}
                  <rect y={tabH} width={w} height={h - tabH}
                    fill={color} fillOpacity={isContainer ? 0.15 : 0.35}
                    stroke={borderColor}
                    strokeWidth={isSelected ? 2.5 : isHovered ? 2 : 1.5} />
                  {/* Package name */}
                  <text x={12} y={tabH + 20} fill={svgPkgText} fontSize={DIAGRAM_FONT} fontWeight="bold">
                    {nameLabel?.text}
                  </text>
                  {isSelected && (
                    <>
                      <rect width={tabW} height={tabH} fill="none" stroke="#f0c040" strokeWidth={3} opacity={0.2} />
                      <rect y={tabH} width={w} height={h - tabH} fill="none" stroke="#f0c040" strokeWidth={3} opacity={0.2} />
                    </>
                  )}
                </g>
              );
            }

            // ── Non-package container (nested mode only): title-bar + children area ──
            // Control nodes (fork/join/merge/decide) should never render as containers
            if (isContainer && !CONTROL_CSS.has(cssClass)) {
              const borderColor = isSelected ? '#f0c040' : isHovered ? '#4d9ad4' : '#4a8ab0';

              return (
                <g
                  key={node.id} data-node-id={node.id}
                  transform={`translate(${pos.x},${pos.y})`}
                  onClick={(e) => onNodeClick(e, node)}
                  onContextMenu={onNodeContextMenu}
                  onMouseEnter={() => setHoveredNodeId(node.id)}
                  onMouseLeave={() => setHoveredNodeId(null)}
                  style={{ cursor: 'pointer' }}
                >
                  {/* Container border */}
                  <rect
                    width={w} height={h} rx={rx}
                    fill={color} fillOpacity={0.25}
                    stroke={borderColor}
                    strokeWidth={isSelected ? 2.5 : isHovered ? 2 : 1.5}
                    {...(node.data?.isRef ? { strokeDasharray: '6 3' } : {})}
                  />
                  {/* Title bar background */}
                  <rect width={w} height={40} rx={rx} fill={color} fillOpacity={0.9} />
                  {rx === 0
                    ? <rect y={0} width={w} height={40} fill={color} fillOpacity={0.9} />
                    : <rect y={4} width={w} height={36} fill={color} fillOpacity={0.9} />
                  }
                  {/* Title bar separator */}
                  <line x1={0} y1={40} x2={w} y2={40} stroke={borderColor} strokeWidth={1.5} />
                  {(relRows.get(node.id) ?? []).map((row, i) => (
                    <text key={row} x={8} y={40 + (i + 1) * 17 - 3} fill={svgTextSub} fontSize={DIAGRAM_FONT} fontFamily="monospace">{row}</text>
                  ))}
                  {/* SysML v2 keyword label */}
                  {kindLabel && (
                    <text x={w / 2} y={14} fill={svgTextSub} fontSize={DIAGRAM_FONT} textAnchor="middle" fontStyle="italic">
                      {kindLabel.text}
                    </text>
                  )}
                  {/* Name label */}
                  {nameLabel && (
                    <text x={w / 2} y={(node.data as Record<string, unknown>)?.isParallel ? 25 : 30} fill={svgText} fontSize={DIAGRAM_FONT} textAnchor="middle" fontWeight="bold">
                      {nameLabel.text}
                    </text>
                  )}
                  {/* Parallel indicator */}
                  {!!(node.data as Record<string, unknown>)?.isParallel && (
                    <text x={w / 2} y={37} fill={svgTextSub} fontSize={DIAGRAM_FONT} textAnchor="middle" fontStyle="italic">
                      «parallel»
                    </text>
                  )}
                  {isSelected && (
                    <rect width={w} height={h} rx={rx} fill="none" stroke="#f0c040" strokeWidth={3} opacity={0.2} />
                  )}
                </g>
              );
            }

            // ── Control nodes: fork/join (bar) and merge/decide (diamond) ──
            const isForkJoin = cssClass === 'forknode' || cssClass === 'joinnode';
            const isMergeDecide = cssClass === 'mergenode' || cssClass === 'decisionnode';
            if (isForkJoin) {
              const borderColor = isSelected ? '#f0c040' : isHovered ? '#aaa' : '#888';
              return (
                <g key={node.id} data-node-id={node.id} transform={`translate(${pos.x},${pos.y})`}
                  onClick={(e) => onNodeClick(e, node)}
                  onContextMenu={onNodeContextMenu}
                  onMouseEnter={() => setHoveredNodeId(node.id)}
                  onMouseLeave={() => setHoveredNodeId(null)}
                  style={{ cursor: 'pointer' }}>
                  <rect width={w} height={h} fill={'#666'} stroke={borderColor} strokeWidth={1.5} rx={2} />
                  <text x={w / 2} y={h + 14} fill={svgTextDim} fontSize={DIAGRAM_FONT} textAnchor="middle">{nameLabel?.text}</text>
                </g>
              );
            }
            if (isMergeDecide) {
              const borderColor = isSelected ? '#f0c040' : isHovered ? '#aaa' : '#888';
              const cx = w / 2, cy = h / 2;
              return (
                <g key={node.id} data-node-id={node.id} transform={`translate(${pos.x},${pos.y})`}
                  onClick={(e) => onNodeClick(e, node)}
                  onContextMenu={onNodeContextMenu}
                  onMouseEnter={() => setHoveredNodeId(node.id)}
                  onMouseLeave={() => setHoveredNodeId(null)}
                  style={{ cursor: 'pointer' }}>
                  <polygon points={`${cx},0 ${w},${cy} ${cx},${h} 0,${cy}`}
                    fill={color} stroke={borderColor} strokeWidth={1.5} />
                  <text x={cx} y={h + 14} fill={svgTextDim} fontSize={DIAGRAM_FONT} textAnchor="middle">{nameLabel?.text}</text>
                </g>
              );
            }

            // ── Start node: filled black circle ──
            if (cssClass === 'startnode') {
              const r = Math.min(w, h) / 2;
              const cx = w / 2, cy = h / 2;
              const borderColor = isSelected ? '#f0c040' : isHovered ? '#ccc' : '#888';
              return (
                <g key={node.id} data-node-id={node.id} transform={`translate(${pos.x},${pos.y})`}
                  onClick={(e) => onNodeClick(e, node)}
                  onContextMenu={onNodeContextMenu}
                  onMouseEnter={() => setHoveredNodeId(node.id)}
                  onMouseLeave={() => setHoveredNodeId(null)}
                  style={{ cursor: 'pointer' }}>
                  <circle cx={cx} cy={cy} r={r} fill={svgCtrlFill} stroke={borderColor} strokeWidth={1.5} />
                </g>
              );
            }

            // ── Done node: bull's-eye (flow final — outer circle + inner filled circle) ──
            if (cssClass === 'donenode') {
              const r = Math.min(w, h) / 2;
              const cx = w / 2, cy = h / 2;
              const borderColor = isSelected ? '#f0c040' : isHovered ? '#ccc' : '#888';
              return (
                <g key={node.id} data-node-id={node.id} transform={`translate(${pos.x},${pos.y})`}
                  onClick={(e) => onNodeClick(e, node)}
                  onContextMenu={onNodeContextMenu}
                  onMouseEnter={() => setHoveredNodeId(node.id)}
                  onMouseLeave={() => setHoveredNodeId(null)}
                  style={{ cursor: 'pointer' }}>
                  <circle cx={cx} cy={cy} r={r} fill="none" stroke={borderColor} strokeWidth={1.5} />
                  <circle cx={cx} cy={cy} r={r * 0.55} fill={svgCtrlFill} stroke="none" />
                </g>
              );
            }

            // ── Terminate node: circle with X cross ──
            if (cssClass === 'terminatenode') {
              const r = Math.min(w, h) / 2;
              const cx = w / 2, cy = h / 2;
              const borderColor = isSelected ? '#f0c040' : isHovered ? '#ccc' : '#888';
              const crossColor = isSelected ? '#f0c040' : isHovered ? '#ccc' : '#aaa';
              const d = r * 0.6;
              return (
                <g key={node.id} data-node-id={node.id} transform={`translate(${pos.x},${pos.y})`}
                  onClick={(e) => onNodeClick(e, node)}
                  onContextMenu={onNodeContextMenu}
                  onMouseEnter={() => setHoveredNodeId(node.id)}
                  onMouseLeave={() => setHoveredNodeId(null)}
                  style={{ cursor: 'pointer' }}>
                  <circle cx={cx} cy={cy} r={r} fill="none" stroke={borderColor} strokeWidth={1.5} />
                  <line x1={cx - d} y1={cy - d} x2={cx + d} y2={cy + d} stroke={crossColor} strokeWidth={1.5} />
                  <line x1={cx + d} y1={cy - d} x2={cx - d} y2={cy + d} stroke={crossColor} strokeWidth={1.5} />
                </g>
              );
            }

            // ── Port node: small square on parent boundary (nested only, config-driven) ──
            if (effectiveViewMode === 'nested' && PORT_CSS.has(cssClass) && vcfg.pinCssClasses.has(cssClass)) {
              const borderColor = isSelected ? '#f0c040' : isHovered ? '#b080e0' : '#7a5a9a';
              const portColor = NODE_COLORS[cssClass] ?? '#1e0a30';
              const portName = nameLabel?.text ?? node.id;

              // Determine which side of parent this port is on (for label placement & arrow)
              const pid = parentOf.get(node.id);
              let side: 'left' | 'right' | 'top' | 'bottom' = 'left';
              if (pid) {
                const pp = nodePos(pid);
                const ps = nodeSz(pid);
                const cx = pos.x + PORT_BORDER_SIZE / 2;
                const cy = pos.y + PORT_BORDER_SIZE / 2;
                const dL = Math.abs(cx - pp.x);
                const dR = Math.abs(cx - (pp.x + ps.w));
                const dT = Math.abs(cy - pp.y);
                const dB = Math.abs(cy - (pp.y + ps.h));
                const minD = Math.min(dL, dR, dT, dB);
                if (minD === dR) side = 'right';
                else if (minD === dT) side = 'top';
                else if (minD === dB) side = 'bottom';
              }

              // Direction-aware arrow: in=inward, out=outward, inout=bidirectional, none=inward default
              const s = PORT_BORDER_SIZE;
              const portDir = node.data?.direction as string | undefined;
              const aRight = `M${s * 0.3},${s * 0.3} L${s * 0.7},${s * 0.5} L${s * 0.3},${s * 0.7}`;
              const aLeft  = `M${s * 0.7},${s * 0.3} L${s * 0.3},${s * 0.5} L${s * 0.7},${s * 0.7}`;
              const aDown  = `M${s * 0.3},${s * 0.3} L${s * 0.5},${s * 0.7} L${s * 0.7},${s * 0.3}`;
              const aUp    = `M${s * 0.3},${s * 0.7} L${s * 0.5},${s * 0.3} L${s * 0.7},${s * 0.7}`;
              // Inward: arrow points INTO the parent (left side → right arrow, right side → left arrow)
              const arrowInward: Record<string, string> = {
                left: aRight, right: aLeft, top: aDown, bottom: aUp,
              };
              // Outward: arrow points AWAY from the parent
              const arrowOutward: Record<string, string> = {
                left: aLeft, right: aRight, top: aUp, bottom: aDown,
              };

              // Label placement outside parent boundary
              const labelProps: { x: number; y: number; textAnchor: 'start' | 'middle' | 'end' } =
                side === 'left'   ? { x: -4, y: s / 2 + 4, textAnchor: 'end' } :
                side === 'right'  ? { x: s + 4, y: s / 2 + 4, textAnchor: 'start' } :
                side === 'top'    ? { x: s / 2, y: -4, textAnchor: 'middle' } :
                                    { x: s / 2, y: s + 12, textAnchor: 'middle' };

              return (
                <g
                  key={node.id} data-node-id={node.id}
                  transform={`translate(${pos.x},${pos.y})`}
                  onClick={(e) => onNodeClick(e, node)}
                  onContextMenu={onNodeContextMenu}
                  onMouseEnter={() => setHoveredNodeId(node.id)}
                  onMouseLeave={() => setHoveredNodeId(null)}
                  style={{ cursor: 'pointer' }}
                >
                  {/* Port square — straddling parent boundary */}
                  <rect width={s} height={s} rx={2}
                    fill={portColor} stroke={borderColor}
                    strokeWidth={isSelected ? 2 : isHovered ? 1.5 : 1} />
                  {isSelected && <rect width={s} height={s} rx={2} fill="none" stroke="#f0c040" strokeWidth={3} opacity={0.25} />}
                  {/* Directional arrow: in=inward, out=outward, inout/none=horizontal line */}
                  {portDir === 'in' ? (
                    <path d={arrowInward[side]} fill="none" stroke="#40c080" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
                  ) : portDir === 'out' ? (
                    <path d={arrowOutward[side]} fill="none" stroke="#c07030" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
                  ) : (
                    <path d={`M${s * 0.2},${s * 0.5} L${s * 0.8},${s * 0.5}`} fill="none" stroke={portDir === 'inout' ? '#4090c0' : '#b0a0d0'} strokeWidth={1.5} strokeLinecap="round" />
                  )}
                  {/* Label outside parent */}
                  <text x={labelProps.x} y={labelProps.y} fill={svgPortText} fontSize={DIAGRAM_FONT} textAnchor={labelProps.textAnchor}>
                    {portName.split(' : ')[0]}
                    <title>{portName}</title>
                  </text>
                </g>
              );
            }

            // ── Parameter/port node: small square on parent boundary (nested only, config-driven) ──
            if (effectiveViewMode === 'nested' && vcfg.pinCssClasses.has(cssClass) && !PORT_CSS.has(cssClass)) {
              const portDir = node.data?.direction as string | undefined;
              const isIn = cssClass === 'actionin' || portDir === 'in';
              const isOut = cssClass === 'actionout' || portDir === 'out';
              const dirColor = isIn ? '#40c080' : isOut ? '#c07030' : '#4090c0';
              const borderColor = isSelected ? '#f0c040' : isHovered ? dirColor : '#6a7a7a';
              const paramColor = NODE_COLORS[cssClass] ?? '#082828';
              const paramName = nameLabel?.text ?? node.id;

              const pid = parentOf.get(node.id);
              let side: 'left' | 'right' | 'top' | 'bottom' = 'left';
              if (pid) {
                const pp = nodePos(pid);
                const ps = nodeSz(pid);
                const cx = pos.x + PORT_BORDER_SIZE / 2;
                const cy = pos.y + PORT_BORDER_SIZE / 2;
                const dL = Math.abs(cx - pp.x);
                const dR = Math.abs(cx - (pp.x + ps.w));
                const dT = Math.abs(cy - pp.y);
                const dB = Math.abs(cy - (pp.y + ps.h));
                const minD = Math.min(dL, dR, dT, dB);
                if (minD === dR) side = 'right';
                else if (minD === dT) side = 'top';
                else if (minD === dB) side = 'bottom';
              }

              const s = PORT_BORDER_SIZE;
              // Direction arrow: in=pointing inward (into action), out=pointing outward (out of action)
              // left side: inward=right arrow, outward=left arrow
              // right side: inward=left arrow, outward=right arrow
              const arrowRight = `M${s * 0.3},${s * 0.3} L${s * 0.7},${s * 0.5} L${s * 0.3},${s * 0.7}`;
              const arrowLeft  = `M${s * 0.7},${s * 0.3} L${s * 0.3},${s * 0.5} L${s * 0.7},${s * 0.7}`;
              const arrowDown  = `M${s * 0.3},${s * 0.3} L${s * 0.5},${s * 0.7} L${s * 0.7},${s * 0.3}`;
              const arrowUp    = `M${s * 0.3},${s * 0.7} L${s * 0.5},${s * 0.3} L${s * 0.7},${s * 0.7}`;
              const arrowIn: Record<string, string> = {
                left: arrowRight, right: arrowLeft, top: arrowDown, bottom: arrowUp,
              };
              const arrowOut: Record<string, string> = {
                left: arrowLeft, right: arrowRight, top: arrowUp, bottom: arrowDown,
              };
              const arrowPath = isIn ? arrowIn[side] : isOut ? arrowOut[side] : `M${s * 0.3},${s * 0.5} L${s * 0.7},${s * 0.5}`;

              const labelProps: { x: number; y: number; textAnchor: 'start' | 'middle' | 'end' } =
                side === 'left'   ? { x: -4, y: s / 2 + 4, textAnchor: 'end' } :
                side === 'right'  ? { x: s + 4, y: s / 2 + 4, textAnchor: 'start' } :
                side === 'top'    ? { x: s / 2, y: -4, textAnchor: 'middle' } :
                                    { x: s / 2, y: s + 12, textAnchor: 'middle' };

              return (
                <g key={node.id} data-node-id={node.id} transform={`translate(${pos.x},${pos.y})`}
                  onClick={(e) => onNodeClick(e, node)}
                  onContextMenu={onNodeContextMenu}
                  onMouseEnter={() => setHoveredNodeId(node.id)}
                  onMouseLeave={() => setHoveredNodeId(null)}
                  style={{ cursor: 'pointer' }}>
                  <rect width={s} height={s} rx={2} fill={paramColor} stroke={borderColor} strokeWidth={isSelected ? 2 : isHovered ? 1.5 : 1} />
                  {isSelected && <rect width={s} height={s} rx={2} fill="none" stroke="#f0c040" strokeWidth={3} opacity={0.25} />}
                  <path d={arrowPath} fill="none" stroke={dirColor} strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
                  <text x={labelProps.x} y={labelProps.y} fill={svgPortText} fontSize={DIAGRAM_FONT} textAnchor={labelProps.textAnchor}>
                    {paramName}
                  </text>
                </g>
              );
            }

            // ── Comment node: folded-corner (note) shape ──
            if (isComment(cssClass)) {
              const fold = 14;
              const bodyLabel = node.children.find((c) => c.id.includes('__usage__'));
              const bodyText = bodyLabel?.text ?? '';
              const commentDisplayName = nameLabel?.text ?? '';
              const { showName, lines, headerH, w: boxW, h: boxH } = commentBox(commentDisplayName, bodyText, w);
              const dynamicH = Math.max(h, boxH);
              const dynamicW = Math.max(w, boxW);
              const borderColor = isSelected ? '#f0c040' : isHovered ? '#c0a040' : '#8a7a40';

              const foldPath = `M0,0 L${dynamicW - fold},0 L${dynamicW},${fold} L${dynamicW},${dynamicH} L0,${dynamicH} Z`;
              const foldTriangle = `M${dynamicW - fold},0 L${dynamicW - fold},${fold} L${dynamicW},${fold}`;

              return (
                <g
                  key={node.id} data-node-id={node.id}
                  transform={`translate(${pos.x},${pos.y})`}
                  onClick={(e) => onNodeClick(e, node)}
                  onContextMenu={onNodeContextMenu}
                  onMouseEnter={() => setHoveredNodeId(node.id)}
                  onMouseLeave={() => setHoveredNodeId(null)}
                  style={{ cursor: 'pointer' }}
                >
                  <path d={foldPath} fill={svgCommentFill} stroke={borderColor} strokeWidth={isSelected ? 2 : 1} />
                  <path d={foldTriangle} fill={svgCommentFold} stroke={borderColor} strokeWidth={0.5} />
                  {isSelected && <path d={foldPath} fill="none" stroke="#f0c040" strokeWidth={3} opacity={0.25} />}
                  {kindLabel && (
                    <text x={dynamicW / 2} y={15} fill={svgCommentLabel} fontSize={DIAGRAM_FONT} textAnchor="middle" fontStyle="italic">{kindLabel.text}</text>
                  )}
                  {showName && (
                    <text x={dynamicW / 2} y={34} fill={svgCommentText} fontSize={DIAGRAM_FONT} textAnchor="middle" fontWeight="bold">{commentDisplayName}</text>
                  )}
                  {lines.map((ln, i) => (
                    <text key={i} x={8} y={headerH + 4 + (i + 1) * COMMENT_LINE_H - 2} fill={svgCommentBody} fontSize={DIAGRAM_FONT}>{ln}</text>
                  ))}
                </g>
              );
            }

            // ── Leaf / tree-mode node: SysML v2 two-compartment box ──
            // Definitions: sharp corners (rx=0), Usages: rounded corners (rx=10)
            {
              const isIn    = cssClass === 'actionin';
              const isOut   = cssClass === 'actionout';
              const isInOut = cssClass === 'actioninout';
              const isParam = isIn || isOut || isInOut;
              const borderColor = isSelected ? '#f0c040' : isHovered
                ? (isIn ? '#60ffb0' : isOut ? '#ffb060' : isInOut ? '#60b0ff' : '#4d9ad4')
                : (isIn ? '#30a060' : isOut ? '#a06020' : isInOut ? '#2060a0' : '#4a5a7a');

              // Compartment labels (attributes/usages inside definitions)
              const ownLabels = node.children.filter((c) => c.id.includes('__usage__'));
              const inheritedLabels = node.children.filter((c) => c.id.includes('__inherited__'));
              const attrLabels = [...ownLabels, ...inheritedLabels];
              const boxRows = relRows.get(node.id) ?? [];
              const rowCount = attrLabels.length + boxRows.length;
              const HEADER_H = 40;
              const ROW_H = 17;
              const hasCompartment = rowCount > 0;
              const hasInherited = inheritedLabels.length > 0;
              // Dynamically compute height: header + compartment rows
              const dynamicH = hasCompartment
                ? HEADER_H + 6 + rowCount * ROW_H + 4
                : h;
              const textW = boxWidth(kindLabel?.text ?? '', nameLabel?.text ?? '', [...attrLabels.map((l) => labelText(l)), ...boxRows], shapeExtra(cssClass));
              const dynamicW = Math.max(w, textW);

              return (
                <g
                  key={node.id} data-node-id={node.id}
                  transform={`translate(${pos.x},${pos.y})`}
                  onClick={(e) => onNodeClick(e, node)}
                  onContextMenu={onNodeContextMenu}
                  onMouseEnter={() => setHoveredNodeId(node.id)}
                  onMouseLeave={() => setHoveredNodeId(null)}
                  style={{ cursor: 'pointer' }}
                >
                  {/* Element-specific shapes per SysML v2 spec */}
                  {cssClass === 'usecasedefinition' || cssClass === 'usecaseusage' ? (
                    // Use case: ellipse/oval (spec 8.2.3.25)
                    <ellipse cx={dynamicW / 2} cy={dynamicH / 2} rx={dynamicW / 2} ry={dynamicH / 2} fill={color} stroke={borderColor} strokeWidth={isSelected ? 2 : isHovered ? 1.5 : 1} />
                  ) : cssClass === 'sendactionusage' ? (
                    // Send action: convex pentagon (arrow shape → pointing right) (spec 8.2.3.17)
                    <polygon
                      points={`0,0 ${dynamicW - 12},0 ${dynamicW},${dynamicH / 2} ${dynamicW - 12},${dynamicH} 0,${dynamicH}`}
                      fill={color} stroke={borderColor} strokeWidth={isSelected ? 2 : isHovered ? 1.5 : 1}
                    />
                  ) : cssClass === 'acceptactionusage' ? (
                    // Accept action: concave pentagon (notched ← on left) (spec 8.2.3.17)
                    <polygon
                      points={`12,0 ${dynamicW},0 ${dynamicW},${dynamicH} 12,${dynamicH} 0,${dynamicH / 2}`}
                      fill={color} stroke={borderColor} strokeWidth={isSelected ? 2 : isHovered ? 1.5 : 1}
                    />
                  ) : (
                    <rect width={dynamicW} height={dynamicH} rx={rx} fill={color} stroke={borderColor} strokeWidth={isSelected ? 2 : isHovered ? 1.5 : 1} {...(node.data?.isRef ? { strokeDasharray: '6 3' } : {})} />
                  )}
                  {isSelected && (cssClass === 'usecasedefinition' || cssClass === 'usecaseusage'
                    ? <ellipse cx={dynamicW / 2} cy={dynamicH / 2} rx={dynamicW / 2} ry={dynamicH / 2} fill="none" stroke="#f0c040" strokeWidth={3} opacity={0.25} />
                    : cssClass === 'sendactionusage'
                    ? <polygon points={`0,0 ${dynamicW - 12},0 ${dynamicW},${dynamicH / 2} ${dynamicW - 12},${dynamicH} 0,${dynamicH}`} fill="none" stroke="#f0c040" strokeWidth={3} opacity={0.25} />
                    : cssClass === 'acceptactionusage'
                    ? <polygon points={`12,0 ${dynamicW},0 ${dynamicW},${dynamicH} 12,${dynamicH} 0,${dynamicH / 2}`} fill="none" stroke="#f0c040" strokeWidth={3} opacity={0.25} />
                    : <rect width={dynamicW} height={dynamicH} rx={rx} fill="none" stroke="#f0c040" strokeWidth={3} opacity={0.25} />
                  )}
                  {/* Requirement text icon (spec 8.2.3.21) */}
                  {(cssClass === 'requirementdefinition' || cssClass === 'requirementusage') && (
                    <g transform={`translate(${dynamicW - 14},3)`} opacity={0.6}>
                      <rect width={8} height={10} rx={1} fill="none" stroke={svgTextSub} strokeWidth={0.8} />
                      <line x1={2} y1={3} x2={6} y2={3} stroke={svgTextSub} strokeWidth={0.6} />
                      <line x1={2} y1={5.5} x2={6} y2={5.5} stroke={svgTextSub} strokeWidth={0.6} />
                      <line x1={2} y1={8} x2={5} y2={8} stroke={svgTextSub} strokeWidth={0.6} />
                    </g>
                  )}
                  {/* Header separator (skip for ellipse and pentagons) */}
                  {cssClass !== 'usecasedefinition' && cssClass !== 'usecaseusage' && cssClass !== 'sendactionusage' && cssClass !== 'acceptactionusage' && (
                    <line x1={0} y1={20} x2={dynamicW} y2={20} stroke={borderColor} strokeWidth={0.5} />
                  )}
                  {/* Direction badge for action in/out/inout params */}
                  {isParam && (
                    <text x={6} y={14} fill={isIn ? '#40c080' : isOut ? '#c07030' : '#4090c0'} fontSize={DIAGRAM_FONT} fontWeight="bold">
                      {isIn ? '▶ in' : isOut ? '◀ out' : '◆ inout'}
                    </text>
                  )}
                  {!isParam && kindLabel && (
                    <text x={dynamicW / 2} y={14} fill={svgTextSub} fontSize={DIAGRAM_FONT} textAnchor="middle" fontStyle="italic">
                      {kindLabel.text}{(node.data as Record<string, unknown>)?.isParallel ? ' «parallel»' : ''}
                    </text>
                  )}
                  {nameLabel && (
                    <text x={dynamicW / 2} y={34} fill={svgText} fontSize={DIAGRAM_FONT} textAnchor="middle" fontWeight="bold">{nameLabel.text}</text>
                  )}
                  {/* Compartment: attribute/usage rows */}
                  {hasCompartment && (
                    <>
                      <line x1={0} y1={HEADER_H} x2={dynamicW} y2={HEADER_H} stroke={borderColor} strokeWidth={0.5} />
                      {boxRows.map((row, i) => (
                        <text key={row} x={8} y={HEADER_H + 6 + (attrLabels.length + i + 1) * ROW_H - 2}
                          fill={svgTextSub} fontSize={DIAGRAM_FONT} fontFamily="monospace">{row}</text>
                      ))}
                      {ownLabels.map((label, i) => (
                        <text
                          key={label.id}
                          x={8}
                          y={HEADER_H + 6 + (i + 1) * ROW_H - 2}
                          fill={svgAttrText}
                          fontSize={DIAGRAM_FONT}
                          fontFamily="monospace"
                        >
                          {labelText(label)}
                        </text>
                      ))}
                      {hasInherited && (
                        <>
                          <line x1={4} y1={HEADER_H + 6 + ownLabels.length * ROW_H + 2} x2={dynamicW - 4} y2={HEADER_H + 6 + ownLabels.length * ROW_H + 2} stroke={borderColor} strokeWidth={0.3} strokeDasharray="3 2" />
                          {inheritedLabels.map((label, i) => (
                            <text
                              key={label.id}
                              x={8}
                              y={HEADER_H + 6 + (ownLabels.length + i + 1) * ROW_H - 2}
                              fill={svgAttrText}
                              fontSize={DIAGRAM_FONT}
                              fontFamily="monospace"
                              fontStyle="italic"
                              opacity={0.6}
                            >
                              {labelText(label)}
                            </text>
                          ))}
                        </>
                      )}
                    </>
                  )}
                </g>
              );
            }
          })}

          {/* Edges (rendered after nodes so lines are visible on top) */}
          {renderEdges.map((edge) => {
            const kind = edge.cssClasses?.[0] ?? 'association';
            const style = EDGE_STYLES[kind] ?? DEFAULT_EDGE_STYLE;
            const c = edgeCenter(edge);
            const label = edge.children[0];
            const edgeLabel = label?.text || kind;
            const isEdgeSelected = selectedEdgeId === edge.id || multiSelectedEdgeIds.has(edge.id);
            return (
              <g key={edge.id}
                opacity={dimmed(edge.id) ? 0.15 : 1}
                onMouseEnter={() => setHoveredEdgeId(edge.id)}
                onMouseLeave={() => setHoveredEdgeId(null)}
                onClick={(e) => onEdgeClick(e, edge)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (multiSelectedEdgeIds.has(edge.id) || multiSelectedNodeIds.size > 0) {
                    const nIds = [...multiSelectedNodeIds];
                    const eIds = [...multiSelectedEdgeIds];
                    setContextMenu({ x: e.clientX, y: e.clientY, type: 'multi', id: '', label: '', nodeIds: nIds, edgeIds: eIds });
                  } else {
                    const edgeRange = edge.data?.range as ContextMenu['range'] | undefined;
                    // Store edge kind + source/target names for code search fallback
                    const edgeKind = edge.cssClasses?.[0] ?? '';
                    const srcNode = allNodes.find(n => n.id === edge.sourceId);
                    const tgtNode = allNodes.find(n => n.id === edge.targetId);
                    const srcName = srcNode?.children.find(c => c.id.endsWith('__label'))?.text;
                    const tgtName = tgtNode?.children.find(c => c.id.endsWith('__label'))?.text;
                    setContextMenu({
                      x: e.clientX, y: e.clientY, type: 'edge', id: edge.id, label: edgeLabel, range: edgeRange,
                      edgeKind, edgeSourceName: srcName, edgeTargetName: tgtName,
                    });
                  }
                }}>
                {/* Invisible wide hit area for click and right-click */}
                <path
                  d={edgePath(edge)}
                  stroke="transparent"
                  strokeWidth={12}
                  fill="none"
                  style={{ cursor: 'pointer' }}
                />
                {/* Dark outline behind edge for contrast against node backgrounds */}
                <path
                  d={edgePath(edge)}
                  stroke={t.bg}
                  strokeWidth={4}
                  fill="none"
                  opacity={0.6}
                />
                {/* Selection glow */}
                {isEdgeSelected && (
                  <path
                    d={edgePath(edge)}
                    stroke="#f0c040"
                    strokeWidth={4}
                    strokeDasharray={style.dash}
                    fill="none"
                    opacity={0.35}
                  />
                )}
                <path
                  d={edgePath(edge)}
                  stroke={isEdgeSelected ? '#f0c040' : style.stroke}
                  strokeWidth={isEdgeSelected || litEdges.has(edge.id) ? 2.5 : 1.5}
                  strokeDasharray={style.dash}
                  fill="none"
                  {...(style.markerEnd ? { markerEnd: style.markerEnd } : {})}
                  {...(style.markerStart ? { markerStart: style.markerStart } : {})}
                />
                {numberOf.has(edge.id) && <title>{`${numberOf.get(edge.id)}: ${label?.text}`}</title>}
                {numberOf.has(edge.id) && badges.get(edge.id)?.map((p, i) => (
                  <g key={i} className="connection-number" transform={`translate(${p.x},${p.y})`} style={{ cursor: 'pointer' }}>
                    <circle r={BADGE_R} fill={t.bg} stroke={isEdgeSelected ? '#f0c040' : style.stroke} strokeWidth={1.2} />
                    <text y={3.5} textAnchor="middle" fontSize={10} fontWeight={700} fill={style.labelColor}>{numberOf.get(edge.id)}</text>
                  </g>
                ))}
                {label && label.text && !numberOf.has(edge.id) && c && (() => {
                  // Use collision-resolved position (along-path displaced) if available
                  const resolvedPos = labelPositions.get(edge.id);
                  const lx = resolvedPos?.x ?? c.x;
                  const ly = resolvedPos?.y ?? (c.y - 4);
                  const rows = resolvedPos?.lines ?? [label.text];
                  // No free place: the text shows on hover, or here once the edge is picked.
                  if (rows.length === 0 && !isEdgeSelected) return <title>{label.text}</title>;
                  const shown = rows.length > 0 ? rows : [label.text];
                  return (
                    <text x={lx} y={ly} fill={style.labelColor} fontSize={DIAGRAM_FONT} textAnchor="middle" fontStyle="italic">
                      {shown.map((row, i) => (
                        <tspan key={i} x={lx} y={ly - (shown.length - 1 - i) * 14}>{row}</tspan>
                      ))}
                    </text>
                  );
                })()}
              </g>
            );
          })}

          {/* The numbered connections, once each */}
          {numbered.length > 0 && isFinite(listAt.x) && (
            <g className="connection-list" transform={`translate(${listAt.x},${listAt.y})`}>
              {numbered.map((e, i) => (
                <g key={e.id} style={{ cursor: 'pointer' }} opacity={dimmed(e.id) ? 0.35 : 1}
                  transform={`translate(${Math.floor(i / Math.ceil(numbered.length / listColumns)) * listColumnW},${(i % Math.ceil(numbered.length / listColumns)) * 18})`}
                  onMouseEnter={() => setHoveredEdgeId(e.id)}
                  onMouseLeave={() => setHoveredEdgeId(null)}
                  onClick={(ev) => onEdgeClick(ev, renderEdges.find((x) => x.id === e.id)!)}>
                  <rect width={listColumnW - 8} height={17} fill="transparent" />
                  <circle cx={BADGE_R} cy={8} r={BADGE_R} fill={t.bg} stroke={t.text} strokeWidth={1} />
                  <text x={BADGE_R} y={11.5} textAnchor="middle" fontSize={10} fontWeight={700} fill={t.text}>{e.n}</text>
                  <text x={BADGE_R * 2 + 8} y={12} fontSize={DIAGRAM_FONT} fill={t.text}
                    fontWeight={litEdges.has(e.id) ? 700 : 400}>{e.text}</text>
                </g>
              ))}
            </g>
          )}

          {/* Rubber-band selection rectangle */}
          {selectionRect && <SelectionRectOverlay rect={selectionRect} scale={transform.scale} />}
        </g>

        {/* SysML v2 View Legend — dynamic per view type */}
        {showLegend && (() => {
          // ── Node legend items (per view type) ──
          type NodeLegendItem = { label: string; fill: string; stroke: string; rx: number; textColor: string; icon?: 'pkg' | 'port' | 'ctrl-fork' | 'ctrl-join' | 'ctrl-decision' | 'ctrl-merge' | 'ctrl-start' | 'ctrl-done' | 'ctrl-terminate' };
          const nodeItems: NodeLegendItem[] = [];

          // Package — all views
          nodeItems.push({ label: tr('diagram.legend_package'), fill: NODE_COLORS.package, stroke: svgPkgStroke, rx: 0, textColor: svgPkgLabel, icon: 'pkg' });

          if (viewType === 'general' || viewType === 'interconnection') {
            nodeItems.push({ label: tr('diagram.legend_part_def'), fill: NODE_COLORS.partdefinition, stroke: svgStroke, rx: 0, textColor: svgTextSub });
            nodeItems.push({ label: tr('diagram.legend_part_usage'), fill: NODE_COLORS.partusage, stroke: svgStroke, rx: 4, textColor: svgTextSub });
            nodeItems.push({ label: tr('diagram.legend_attribute_def'), fill: NODE_COLORS.attributedefinition, stroke: '#8aaa8a', rx: 0, textColor: '#3a6a3a' });
            nodeItems.push({ label: tr('diagram.legend_connection_def'), fill: NODE_COLORS.connectiondefinition, stroke: '#aa8a6a', rx: 0, textColor: '#6a4a2a' });
            nodeItems.push({ label: tr('diagram.legend_port_def'), fill: NODE_COLORS.portdefinition, stroke: svgPortStroke, rx: 0, textColor: svgPortText });
            nodeItems.push({ label: tr('diagram.legend_port_usage'), fill: NODE_COLORS.portusage, stroke: svgPortStroke, rx: 0, textColor: svgPortText, icon: 'port' });
            nodeItems.push({ label: tr('diagram.legend_item_def'), fill: NODE_COLORS.itemdefinition, stroke: '#aa8a50', rx: 0, textColor: '#6a4a20' });
            nodeItems.push({ label: tr('diagram.legend_interface_def'), fill: NODE_COLORS.interfacedefinition, stroke: '#8a6aaa', rx: 0, textColor: '#5a3a8a' });
            nodeItems.push({ label: tr('diagram.legend_enum_def'), fill: NODE_COLORS.enumdefinition, stroke: '#6aaa8a', rx: 0, textColor: '#2a5a40' });
            nodeItems.push({ label: tr('diagram.legend_requirement_def'), fill: NODE_COLORS.requirementdefinition, stroke: '#aa6a6a', rx: 0, textColor: '#6a2a2a' });
            nodeItems.push({ label: tr('diagram.legend_requirement_usage'), fill: NODE_COLORS.requirementusage, stroke: '#aa6a6a', rx: 4, textColor: '#6a2a2a' });
            nodeItems.push({ label: tr('diagram.legend_constraint_def'), fill: NODE_COLORS.constraintdefinition, stroke: '#aa7a5a', rx: 0, textColor: '#6a3a1a' });
            nodeItems.push({ label: tr('diagram.legend_use_case_def'), fill: NODE_COLORS.usecasedefinition, stroke: '#6a7aaa', rx: 10, textColor: '#3a4a7a' });
            nodeItems.push({ label: tr('diagram.legend_calculation_def'), fill: NODE_COLORS.calcdefinition, stroke: '#5a9aaa', rx: 0, textColor: '#2a5a6a' });
            nodeItems.push({ label: tr('diagram.legend_allocation_def'), fill: NODE_COLORS.allocationdefinition, stroke: '#aa9050', rx: 0, textColor: '#6a5010' });
            nodeItems.push({ label: tr('diagram.legend_view_def'), fill: NODE_COLORS.viewdefinition, stroke: '#6aaaaa', rx: 0, textColor: '#2a6a6a' });
            nodeItems.push({ label: tr('diagram.legend_viewpoint_def'), fill: NODE_COLORS.viewpointdefinition, stroke: '#7a7aaa', rx: 0, textColor: '#4a4a7a' });
            nodeItems.push({ label: tr('diagram.legend_metadata_def'), fill: NODE_COLORS.metadatadefinition, stroke: '#8a6a8a', rx: 0, textColor: '#5a3a5a' });
            nodeItems.push({ label: tr('diagram.legend_comment'), fill: NODE_COLORS.comment, stroke: svgCommentStroke, rx: 0, textColor: svgCommentLabel });
          }

          if (viewType === 'action-flow') {
            nodeItems.push({ label: tr('diagram.legend_action_def'), fill: NODE_COLORS.actiondefinition, stroke: '#5aaaaa', rx: 0, textColor: '#2a6a6a' });
            nodeItems.push({ label: tr('diagram.legend_action_usage'), fill: NODE_COLORS.actionusage, stroke: '#5aaaaa', rx: 4, textColor: '#2a6a6a' });
            nodeItems.push({ label: tr('diagram.legend_send_action'), fill: NODE_COLORS.sendactionusage, stroke: '#5a9aba', rx: 4, textColor: '#2a5a7a' });
            nodeItems.push({ label: tr('diagram.legend_accept_action'), fill: NODE_COLORS.acceptactionusage, stroke: '#5a9aba', rx: 4, textColor: '#2a5a7a' });
            nodeItems.push({ label: tr('diagram.legend_if_action'), fill: NODE_COLORS.ifactionusage, stroke: '#5aa0b0', rx: 4, textColor: '#2a6070' });
            nodeItems.push({ label: tr('diagram.legend_for_loop'), fill: NODE_COLORS.forloopactionusage, stroke: '#5ab0b0', rx: 4, textColor: '#2a7070' });
            nodeItems.push({ label: tr('diagram.legend_action_in'), fill: NODE_COLORS.actionin, stroke: '#5aaa78', rx: 2, textColor: '#2a6a40' });
            nodeItems.push({ label: tr('diagram.legend_action_out'), fill: NODE_COLORS.actionout, stroke: '#aa5a5a', rx: 2, textColor: '#7a2a2a' });
            nodeItems.push({ label: tr('diagram.legend_fork_node'), fill: NODE_COLORS.forknode, stroke: '#999', rx: 0, textColor: '#555', icon: 'ctrl-fork' });
            nodeItems.push({ label: tr('diagram.legend_join_node'), fill: NODE_COLORS.joinnode, stroke: '#999', rx: 0, textColor: '#555', icon: 'ctrl-join' });
            nodeItems.push({ label: tr('diagram.legend_decision_node'), fill: NODE_COLORS.decisionnode, stroke: '#aaaaaa', rx: 0, textColor: '#5a5a3a', icon: 'ctrl-decision' });
            nodeItems.push({ label: tr('diagram.legend_merge_node'), fill: NODE_COLORS.mergenode, stroke: '#aaaaaa', rx: 0, textColor: '#5a5a3a', icon: 'ctrl-merge' });
            nodeItems.push({ label: tr('diagram.legend_start'), fill: NODE_COLORS.startnode, stroke: '#999', rx: 0, textColor: '#555', icon: 'ctrl-start' });
            nodeItems.push({ label: tr('diagram.legend_done'), fill: NODE_COLORS.donenode, stroke: '#999', rx: 0, textColor: '#555', icon: 'ctrl-done' });
          }

          if (viewType === 'state-transition') {
            nodeItems.push({ label: tr('diagram.legend_state_def'), fill: NODE_COLORS.statedefinition, stroke: '#aaaa5a', rx: 0, textColor: '#5a5a20' });
            nodeItems.push({ label: tr('diagram.legend_state_usage'), fill: NODE_COLORS.stateusage, stroke: '#aaaa5a', rx: 10, textColor: '#5a5a20' });
            nodeItems.push({ label: tr('diagram.legend_entry_do_exit'), fill: NODE_COLORS.entryactionusage, stroke: '#5aaa90', rx: 4, textColor: '#2a6a50' });
            nodeItems.push({ label: tr('diagram.legend_start'), fill: NODE_COLORS.startnode, stroke: '#999', rx: 0, textColor: '#555', icon: 'ctrl-start' });
            nodeItems.push({ label: tr('diagram.legend_done'), fill: NODE_COLORS.donenode, stroke: '#999', rx: 0, textColor: '#555', icon: 'ctrl-done' });
            nodeItems.push({ label: tr('diagram.legend_terminate'), fill: NODE_COLORS.terminatenode, stroke: '#999', rx: 0, textColor: '#555', icon: 'ctrl-terminate' });
          }

          // ── Edge legend items (per view type) ──
          type EdgeLegendItem = { label: string; color: string; dash?: string };
          const edgeItems: EdgeLegendItem[] = [];
          if (effectiveViewMode === 'tree') {
            edgeItems.push({ label: `◆── ${tr('diagram.edge_composition')}`, color: '#9cdcfe' });
            edgeItems.push({ label: `◇── ${tr('diagram.edge_noncomposite')}`, color: '#9cdcfe' });
          }
          if (viewType === 'general' || viewType === 'interconnection') {
            edgeItems.push({ label: `◁── ${tr('diagram.edge_specializes')}`, color: '#9e9e9e' });
            edgeItems.push({ label: `──▷ ${tr('diagram.edge_subsets')}`, color: '#9e9e9e' });
            edgeItems.push({ label: `|──▷ ${tr('diagram.edge_redefines')}`, color: '#9e9e9e' });
            edgeItems.push({ label: `- -◁ ${tr('diagram.edge_defined_by')}`, color: '#6a7a8a', dash: '4,3' });
            edgeItems.push({ label: `──▶ ${tr('diagram.edge_flow')}`, color: '#4ec9b0' });
            edgeItems.push({ label: `──▷ ${tr('diagram.edge_connection')}`, color: '#777' });
          }
          if (viewType === 'interconnection') {
            edgeItems.push({ label: `- - ${tr('diagram.edge_bind')}`, color: '#9090c0', dash: '4,3' });
          }
          if (viewType === 'action-flow') {
            edgeItems.push({ label: `──▷ ${tr('diagram.edge_succession')}`, color: '#4ec9b0' });
            edgeItems.push({ label: `──▶ ${tr('diagram.edge_flow')}`, color: '#4ec9b0' });
          }
          if (viewType === 'state-transition') {
            edgeItems.push({ label: `──▶ ${tr('diagram.edge_transition')}`, color: '#4ec9b0' });
          }
          if (viewType === 'general') {
            edgeItems.push({ label: `──▷ ${tr('diagram.edge_succession')}`, color: '#4ec9b0' });
            edgeItems.push({ label: `──▷ ${tr('diagram.edge_ref_subsets')}`, color: '#9e9e9e' });
            edgeItems.push({ label: `- -▷ ${tr('diagram.edge_satisfy')}`, color: '#e06060', dash: '6,3' });
            edgeItems.push({ label: `- -▷ ${tr('diagram.edge_verify')}`, color: '#60b060', dash: '6,3' });
            edgeItems.push({ label: `- -▷ ${tr('diagram.edge_allocate')}`, color: '#c0a060', dash: '6,3' });
            edgeItems.push({ label: `- - ${tr('diagram.edge_annotate')}`, color: '#a0a060', dash: '4,3' });
          }
          // Deduplicate edges
          const seenEdge = new Set<string>();
          const uniqueEdges = edgeItems.filter(item => { if (seenEdge.has(item.label)) return false; seenEdge.add(item.label); return true; });

          // Compute layout
          const viewLabel = ({
            'general': tr('diagram.view_label_general'),
            'interconnection': tr('diagram.view_label_interconnection'),
            'action-flow': tr('diagram.view_label_action_flow'),
            'state-transition': tr('diagram.view_label_state_transition'),
            'sequence': tr('diagram.view_label_sequence'),
            'grid': tr('diagram.view_label_grid'),
            'browser': tr('diagram.view_label_browser'),
            'geometry': tr('diagram.view_label_geometry'),
          } as Record<string, string>)[viewType];
          const ROW = 16;
          const nodeStart = 18;
          const edgeStart = nodeStart + nodeItems.length * ROW + 6;
          const totalH = edgeStart + uniqueEdges.length * ROW + 4;

          return (
            <g transform="translate(10,10)">
              {/* Background */}
              <rect x={-6} y={-4} width={170} height={totalH} rx={4} fill={'rgba(245,245,245,0.9)'} stroke={'#ccc'} strokeWidth={0.5} />
              {/* View type label */}
              <text x={0} y={10} fill={svgCtrlFill} fontSize={10} fontWeight={600}>{viewLabel}</text>
              {/* Node shapes */}
              {nodeItems.map((item, i) => (
                <g key={item.label} transform={`translate(0,${nodeStart + i * ROW})`}>
                  {item.icon === 'pkg' ? <>
                    <rect width={10} height={5} fill={item.fill} stroke={item.stroke} strokeWidth={1} />
                    <rect y={5} width={14} height={7} fill={item.fill} stroke={item.stroke} strokeWidth={1} />
                  </> : item.icon === 'port' ? <>
                    <rect width={10} height={10} rx={1} fill={item.fill} stroke={item.stroke} strokeWidth={1} y={1} />
                    <path d="M7,3 L4,6 L7,9" fill="none" stroke={item.stroke} strokeWidth={1} />
                  </> : item.icon === 'ctrl-fork' || item.icon === 'ctrl-join' ? <>
                    <rect width={14} height={3} fill={item.stroke} rx={1} y={5} />
                  </> : item.icon === 'ctrl-decision' || item.icon === 'ctrl-merge' ? <>
                    <polygon points="7,1 14,6 7,11 0,6" fill={item.fill} stroke={item.stroke} strokeWidth={1} />
                  </> : item.icon === 'ctrl-start' ? <>
                    <circle cx={6} cy={6} r={5} fill={'#333'} />
                  </> : item.icon === 'ctrl-done' ? <>
                    <circle cx={6} cy={6} r={5} fill="none" stroke={'#333'} strokeWidth={1.5} />
                    <circle cx={6} cy={6} r={3} fill={'#333'} />
                  </> : item.icon === 'ctrl-terminate' ? <>
                    <circle cx={6} cy={6} r={5} fill="none" stroke={'#333'} strokeWidth={1.5} />
                    <line x1={2} y1={2} x2={10} y2={10} stroke={'#333'} strokeWidth={1.5} />
                    <line x1={10} y1={2} x2={2} y2={10} stroke={'#333'} strokeWidth={1.5} />
                  </> : <>
                    <rect width={12} height={10} rx={item.rx} fill={item.fill} stroke={item.stroke} strokeWidth={1} y={1} />
                  </>}
                  <text x={18} y={10} fill={item.textColor} fontSize={9}>{item.label}</text>
                </g>
              ))}
              {/* Divider */}
              <line x1={0} y1={edgeStart - 3} x2={150} y2={edgeStart - 3} stroke={'#ccc'} strokeWidth={0.5} />
              {/* Edge styles */}
              {uniqueEdges.map(({ label, color, dash }, i) => (
                <g key={label} transform={`translate(0,${edgeStart + i * ROW})`}>
                  <line x1={0} y1={7} x2={20} y2={7} stroke={color} strokeWidth={1.5} strokeDasharray={dash} />
                  <text x={24} y={11} fill={color} fontSize={9}>{label}</text>
                </g>
              ))}
            </g>
          );
        })()}
      </svg>

      {/* Right-click context menu */}
      {contextMenu && (
        <DiagramContextMenu
          menu={contextMenu}
          onClose={() => setContextMenu(null)}
          onHideNode={onHideNode}
          onHideEdge={onHideEdge}
          onHideNodes={onHideNodes}
          onHideEdges={onHideEdges}
          onShowOnly={onShowOnly}
          onNodeSelect={onNodeSelect}
          onEdgeSelect={onEdgeSelect}
          onEdgeGoToCode={onEdgeGoToCode}
          lockMap={lockMap}
          currentUserId={currentUserId}
          onCheckOut={onCheckOut}
          onCheckIn={onCheckIn}
          onRequestLock={onRequestLock}
          getDescendants={descendantCache}
          clearMultiSelection={() => setMultiSelectedNodeIds(new Set())}
        />
      )}
    </div>
  );
}
