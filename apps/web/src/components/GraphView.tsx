import type { GraphDirection, GraphNodeType, LinkKind } from '@yesson/contracts';
import { Select, Tooltip } from '@yesson/ui';
import Graph from 'graphology';
import forceAtlas2 from 'graphology-layout-forceatlas2';
import FA2Layout from 'graphology-layout-forceatlas2/worker';
import {
  Maximize2,
  Network,
  Pause,
  Play,
  RotateCcw,
  Search,
  SlidersHorizontal,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import Sigma from 'sigma';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatNumber } from '../lib/i18n/formatters';
import { useI18n } from '../lib/i18n/I18nProvider';
import type { MessageKey } from '../lib/i18n/types';
import {
  buildFilteredGraphData,
  type ClientExtractedLink,
  type ClientGraphData,
  type ClientGraphNode,
  generateSyntheticGraphData,
} from '../lib/link-graph';
import { areTestHooksEnabled } from '../lib/test-hooks';
import type { WorkspacePageRecord } from '../types/page';
import type { TeamspaceRecord } from '../types/workspace';

export type GraphColorGroup = 'teamspace' | 'type' | 'degree';

export interface GraphViewProps {
  mode: 'global' | 'local';
  pages: readonly WorkspacePageRecord[];
  links: readonly ClientExtractedLink[];
  snippetsByPage: ReadonlyMap<string, string>;
  teamspaces: readonly TeamspaceRecord[];
  centerPageId?: string | null;
  theme: 'light' | 'dark';
  onOpenPage: (pageId: string) => void;
  onOpenPagePeek: (pageId: string) => void;
  onClose?: () => void;
  onExpandToGlobal?: () => void;
  initialStressPreset?: '10k' | null;
}

declare global {
  interface Window {
    __YESSON_GRAPH_BENCH__?: {
      nodeCount: number;
      edgeCount: number;
      webglActive: boolean;
      isSoftwareWebGL: boolean;
      measurePanZoomFps: (frames?: number) => Promise<{
        fps: number;
        avgFrameMs: number;
        p95FrameMs: number;
        frames: number;
      }>;
    };
  }
}

const NODE_TYPE_COLORS: Record<GraphNodeType, string> = {
  page: '#3b82f6',
  database: '#8b5cf6',
  row: '#14b8a6',
};

const NODE_TYPE_LABEL_KEYS: Record<GraphNodeType, MessageKey> = {
  page: 'graph.nodeType.page',
  database: 'graph.nodeType.database',
  row: 'graph.nodeType.row',
};

const EDGE_KIND_COLORS: Record<LinkKind, string> = {
  wikilink: '#60a5fa',
  mention: '#a78bfa',
  relation: '#34d399',
  synced_block: '#f87171',
  embed: '#fbbf24',
};

const TEAMSPACE_PALETTE = [
  '#3b82f6',
  '#10b981',
  '#f59e0b',
  '#ec4899',
  '#8b5cf6',
  '#06b6d4',
  '#ef4444',
];

function colorForNode(
  node: ClientGraphNode,
  colorBy: GraphColorGroup,
  centerId: string | null,
  teamspaceIndexMap: ReadonlyMap<string, number>,
): string {
  if (centerId && node.id === centerId) {
    return '#f97316';
  }
  if (colorBy === 'type') {
    return NODE_TYPE_COLORS[node.type] ?? '#3b82f6';
  }
  if (colorBy === 'degree') {
    const deg = node.inDegree + node.outDegree;
    if (deg === 0) return '#94a3b8';
    if (deg >= 5) return '#f59e0b';
    return '#0ea5e9';
  }
  // colorBy === 'teamspace'
  if (!node.teamspaceId) {
    return '#6366f1';
  }
  const idx = teamspaceIndexMap.get(node.teamspaceId) ?? 0;
  return TEAMSPACE_PALETTE[idx % TEAMSPACE_PALETTE.length] ?? '#3b82f6';
}

const ALL_NODE_TYPES: readonly GraphNodeType[] = ['page', 'database', 'row'];
const ALL_EDGE_KINDS: readonly LinkKind[] = ['wikilink', 'mention', 'relation', 'synced_block'];

export function GraphView({
  mode,
  pages,
  links,
  snippetsByPage,
  teamspaces,
  centerPageId = null,
  theme,
  onOpenPage,
  onOpenPagePeek,
  onClose,
  onExpandToGlobal,
  initialStressPreset = null,
}: GraphViewProps) {
  const { formatPrefs, t } = useI18n();
  const [search, setSearch] = useState('');
  const [selectedTeamspaceId, setSelectedTeamspaceId] = useState<string>('');
  const [nodeTypes, setNodeTypes] = useState<GraphNodeType[]>(['page', 'database', 'row']);
  const [edgeKinds, setEdgeKinds] = useState<LinkKind[]>([
    'wikilink',
    'mention',
    'relation',
    'synced_block',
  ]);
  const [includeOrphans, setIncludeOrphans] = useState(true);
  const [colorBy, setColorBy] = useState<GraphColorGroup>('teamspace');
  const [depth, setDepth] = useState<number>(mode === 'local' ? 1 : 2);
  const [direction, setDirection] = useState<GraphDirection>('both');
  const [controlsOpen, setControlsOpen] = useState(
    mode === 'global' && (typeof window === 'undefined' || window.innerWidth > 768),
  );
  const [layoutRunning, setLayoutRunning] = useState(false);
  const [webglError, setWebglError] = useState<string | null>(null);
  const stressMode = initialStressPreset;

  const [hoveredNode, setHoveredNode] = useState<ClientGraphNode | null>(null);
  const hoveredNodeIdRef = useRef<string | null>(null);
  const hoveredNeighborsRef = useRef<Set<string>>(new Set());

  const canvasRef = useRef<HTMLDivElement | null>(null);
  const sigmaRef = useRef<Sigma | null>(null);
  const graphRef = useRef<Graph | null>(null);
  const fa2Ref = useRef<FA2Layout | null>(null);

  const onOpenPageRef = useRef(onOpenPage);
  onOpenPageRef.current = onOpenPage;
  const onOpenPagePeekRef = useRef(onOpenPagePeek);
  onOpenPagePeekRef.current = onOpenPagePeek;
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const colorByRef = useRef(colorBy);
  colorByRef.current = colorBy;

  const syntheticData = useMemo<ClientGraphData | null>(() => {
    if (stressMode === '10k') {
      return generateSyntheticGraphData(10_000, 50_000);
    }
    return null;
  }, [stressMode]);

  const graphData = useMemo<ClientGraphData>(() => {
    if (syntheticData) {
      return syntheticData;
    }
    return buildFilteredGraphData(pages, links, snippetsByPage, {
      teamspaceId: selectedTeamspaceId || null,
      nodeTypes,
      edgeKinds,
      search,
      includeOrphans,
      centerId: mode === 'local' ? centerPageId : null,
      ...(mode === 'local' ? { depth } : {}),
      direction,
    });
  }, [
    syntheticData,
    pages,
    links,
    snippetsByPage,
    selectedTeamspaceId,
    nodeTypes,
    edgeKinds,
    search,
    includeOrphans,
    mode,
    centerPageId,
    depth,
    direction,
  ]);

  const nodeById = useMemo(() => {
    const m = new Map<string, ClientGraphNode>();
    for (const n of graphData.nodes) {
      m.set(n.id, n);
    }
    return m;
  }, [graphData.nodes]);
  const nodeByIdRef = useRef(nodeById);
  nodeByIdRef.current = nodeById;

  const teamspaceIndexMap = useMemo(() => {
    const m = new Map<string, number>();
    teamspaces.forEach((ts, idx) => m.set(ts.id, idx));
    m.set('ts-general', 0);
    m.set('ts-eng', 1);
    m.set('ts-product', 2);
    return m;
  }, [teamspaces]);
  const teamspaceIndexMapRef = useRef(teamspaceIndexMap);
  teamspaceIndexMapRef.current = teamspaceIndexMap;

  // Effect 1: Build graphology instance + mount Sigma.js WebGL renderer (topology lifecycle ONLY;
  // theme & colorBy changes update in-place in Effect 2 with zero WebGL teardown)
  useEffect(() => {
    const container = canvasRef.current;
    if (!container) return;

    // Tear down any previous instances cleanly
    if (fa2Ref.current) {
      fa2Ref.current.kill();
      fa2Ref.current = null;
    }
    if (sigmaRef.current) {
      sigmaRef.current.kill();
      sigmaRef.current = null;
    }

    const graph = new Graph({ multi: false, allowSelfLoops: false, type: 'directed' });
    const count = graphData.nodes.length;
    const activeCenter = mode === 'local' ? centerPageId : null;
    const isLarge = count >= 1000;
    const isSmall = count > 0 && count <= 4;
    const activeTheme = themeRef.current;
    const activeColorBy = colorByRef.current;
    const activeTsMap = teamspaceIndexMapRef.current;

    // Deterministic golden-angle spiral initial placement (spread well for 1-4 nodes & fast at 10k)
    const goldenAngle = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < count; i += 1) {
      const n = graphData.nodes[i]!;
      const isCenter = activeCenter !== null && n.id === activeCenter;
      const radius = isCenter ? 0 : isSmall ? 24 + i * 10 : Math.sqrt(i + 1) * (isLarge ? 12 : 18);
      const angle = isSmall ? (i * 2 * Math.PI) / Math.max(1, count) : i * goldenAngle;
      const degree = n.inDegree + n.outDegree;
      const size = isCenter
        ? isSmall
          ? 12
          : 13
        : isLarge
          ? Math.min(6, 2.2 + Math.sqrt(degree) * 0.6)
          : isSmall
            ? Math.min(10, 8 + Math.sqrt(degree) * 1.2)
            : Math.min(12, 5.5 + Math.sqrt(degree) * 1.8);

      graph.addNode(n.id, {
        label: n.title || t('common.untitled'),
        labelColor: activeTheme === 'dark' ? '#e6e6e4' : '#37352f',
        x: isCenter ? 0 : Math.cos(angle) * radius,
        y: isCenter ? 0 : Math.sin(angle) * radius,
        size,
        color: colorForNode(n, activeColorBy, activeCenter, activeTsMap),
      });
    }

    for (const e of graphData.edges) {
      if (
        graph.hasNode(e.source) &&
        graph.hasNode(e.target) &&
        !graph.hasEdge(e.source, e.target)
      ) {
        graph.addEdgeWithKey(e.id, e.source, e.target, {
          color:
            activeTheme === 'dark'
              ? `${EDGE_KIND_COLORS[e.kind] ?? '#64748b'}99`
              : `${EDGE_KIND_COLORS[e.kind] ?? '#94a3b8'}aa`,
          size: isLarge ? 0.6 : 1.4,
          kind: e.kind,
        });
      }
    }

    graphRef.current = graph;
    setWebglError(null);

    const applyBoundedSmallGraphCamera = (s: Sigma) => {
      if (graph.order > 0 && graph.order <= 4) {
        s.getCamera().setState({
          x: 0.5,
          y: 0.5,
          ratio: graph.order === 1 ? 1.8 : 1.35,
        });
      }
    };

    let sigma: Sigma | null = null;
    try {
      sigma = new Sigma(graph, container, {
        settings: {
          allowInvalidContainer: true,
          itemSizesReference: 'screen',
          stagePadding: 80,
          minCameraRatio: 0.25,
          maxCameraRatio: 4,
          renderEdgeLabels: false,
          labelRenderedSizeThreshold: isLarge ? 6.5 : 4,
          labelDensity: isLarge ? 0.04 : 0.25,
          labelGridCellSize: isLarge ? 90 : 60,
          hideEdgesOnMove: isLarge,
          hideLabelsOnMove: isLarge,
          renderLabels: !isLarge,
          enableEdgeEvents: false,
          antialiasEdges: !isLarge,
          antialiasNodes: !isLarge,
          pickingDownSizingRatio: isLarge ? 4 : 1,
        },
        nodeReducer: (node, data) => {
          const hoveredId = hoveredNodeIdRef.current;
          const labelColor = themeRef.current === 'dark' ? '#e6e6e4' : '#37352f';
          if (!hoveredId) return { ...data, labelColor };
          if (node === hoveredId) {
            return {
              ...data,
              labelColor,
              highlighted: true,
              zIndex: 2,
              size: Number(data['size'] ?? 6) * 1.35,
            };
          }
          if (hoveredNeighborsRef.current.has(node)) {
            return {
              ...data,
              labelColor,
              zIndex: 1,
            };
          }
          return {
            ...data,
            label: '',
            labelColor,
            color: themeRef.current === 'dark' ? '#3a3a3d' : '#d4d4d8',
            zIndex: 0,
          };
        },
        edgeReducer: (edge, data) => {
          const hoveredId = hoveredNodeIdRef.current;
          if (!hoveredId) return data;
          if (graph.hasExtremity(edge, hoveredId)) {
            return {
              ...data,
              size: Math.max(1.8, Number(data['size'] ?? 1)),
              zIndex: 2,
            };
          }
          return {
            ...data,
            hidden: true,
          };
        },
      });

      sigmaRef.current = sigma;
      applyBoundedSmallGraphCamera(sigma);

      sigma.on('enterNode', ({ node }) => {
        hoveredNodeIdRef.current = node;
        hoveredNeighborsRef.current = new Set(graph.neighbors(node));
        setHoveredNode(nodeByIdRef.current.get(node) ?? null);
        sigma?.refresh({ skipIndexation: true });
      });

      sigma.on('leaveNode', () => {
        hoveredNodeIdRef.current = null;
        hoveredNeighborsRef.current = new Set();
        setHoveredNode(null);
        sigma?.refresh({ skipIndexation: true });
      });

      sigma.on('clickNode', ({ node, event }) => {
        const orig = event.original as MouseEvent | TouchEvent | undefined;
        const isMod = Boolean(orig && 'ctrlKey' in orig && (orig.ctrlKey || orig.metaKey));
        if (node.startsWith('syn-n-')) return;
        if (isMod) {
          onOpenPagePeekRef.current(node);
        } else {
          onOpenPageRef.current(node);
        }
      });
    } catch (err) {
      setWebglError(err instanceof Error ? err.message : t('graph.webGLRendererUnavailable'));
    }

    // Launch ForceAtlas2 web worker for organic layout settle
    let settleTimer: number | null = null;
    if (graph.order > 1 && graph.order <= 2500 && typeof Worker !== 'undefined') {
      try {
        const settings = forceAtlas2.inferSettings(graph);
        const fa2 = new FA2Layout(graph, {
          settings: {
            ...settings,
            barnesHutOptimize: graph.order > 120,
            gravity: mode === 'local' ? 1.4 : 0.8,
            scalingRatio: mode === 'local' ? 6 : 10,
            slowDown: 3,
          },
        });
        fa2.start();
        fa2Ref.current = fa2;
        setLayoutRunning(true);

        settleTimer = window.setTimeout(() => {
          if (fa2Ref.current && fa2Ref.current.isRunning()) {
            fa2Ref.current.stop();
            setLayoutRunning(false);
          }
          if (sigmaRef.current) {
            applyBoundedSmallGraphCamera(sigmaRef.current);
          }
        }, 1200);
      } catch {
        setLayoutRunning(false);
      }
    } else {
      setLayoutRunning(false);
    }

    // Detect whether WebGL is backed by CPU SwiftShader (headless CI without GPU)
    let isSoftwareWebGL = false;
    try {
      const probeCanvas = document.createElement('canvas');
      const gl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl');
      if (gl) {
        const renderer = String(gl.getParameter(gl.RENDERER) ?? '');
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        const unmasked = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) ?? '') : '';
        isSoftwareWebGL = /swiftshader|llvmpipe|software/i.test(`${renderer} ${unmasked}`);
      }
    } catch {
      isSoftwareWebGL = false;
    }

    // Expose live WebGL pan/zoom FPS benchmark hook only in DEV / test-hooks mode (BUG-042)
    if (areTestHooksEnabled()) {
      window.__YESSON_GRAPH_BENCH__ = {
        nodeCount: graph.order,
        edgeCount: graph.size,
        webglActive: Boolean(sigma),
        isSoftwareWebGL,
        measurePanZoomFps: async (frames = 30) => {
          const s = sigmaRef.current;
          const camera = s?.getCamera();
          // Wait 2 rAF ticks so initial WebGL buffer upload settles before measuring pan/zoom
          for (let w = 0; w < 2; w += 1) {
            await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
          }
          const durations: number[] = [];
          // Start a smooth animated pan/zoom so Sigma's WebGL hideEdgesOnMove fast path is active
          const animPromise = camera
            ? camera.animate(
                { x: 0.58, y: 0.44, ratio: 0.65 },
                { duration: Math.max(450, frames * 18) },
              )
            : Promise.resolve();
          let last = performance.now();
          for (let f = 0; f < frames; f += 1) {
            await new Promise<void>((resolve) => {
              window.requestAnimationFrame(() => {
                const now = performance.now();
                durations.push(now - last);
                last = now;
                resolve();
              });
            });
          }
          await animPromise;
          const sorted = durations.slice().sort((a, b) => a - b);
          const sum = durations.reduce((acc, v) => acc + v, 0);
          const avg = sum / Math.max(1, durations.length);
          const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? avg;
          return {
            fps: Number((1000 / Math.max(0.1, avg)).toFixed(1)),
            avgFrameMs: Number(avg.toFixed(2)),
            p95FrameMs: Number(p95.toFixed(2)),
            frames: durations.length,
          };
        },
      };
    }

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            try {
              sigmaRef.current?.resize();
              sigmaRef.current?.refresh({ skipIndexation: true });
            } catch {
              // Ignore resize during unmount
            }
          })
        : null;
    if (resizeObserver) {
      resizeObserver.observe(container);
    }

    return () => {
      resizeObserver?.disconnect();
      if (settleTimer !== null) {
        window.clearTimeout(settleTimer);
      }
      if (fa2Ref.current) {
        fa2Ref.current.kill();
        fa2Ref.current = null;
      }
      if (sigmaRef.current) {
        sigmaRef.current.kill();
        sigmaRef.current = null;
      }
      if (areTestHooksEnabled()) {
        delete window.__YESSON_GRAPH_BENCH__;
      }
    };
  }, [graphData, mode, centerPageId, t]);

  // Effect 2: In-place theme & color-group updates without tearing down the Sigma WebGL context
  useEffect(() => {
    const sigma = sigmaRef.current;
    const graph = graphRef.current;
    if (!sigma || !graph) return;

    const activeCenter = mode === 'local' ? centerPageId : null;
    const nextLabelColor = theme === 'dark' ? '#e6e6e4' : '#37352f';

    for (const n of graphData.nodes) {
      if (graph.hasNode(n.id)) {
        graph.setNodeAttribute(
          n.id,
          'color',
          colorForNode(n, colorBy, activeCenter, teamspaceIndexMap),
        );
        graph.setNodeAttribute(n.id, 'labelColor', nextLabelColor);
      }
    }
    for (const e of graphData.edges) {
      if (graph.hasEdge(e.id)) {
        graph.setEdgeAttribute(
          e.id,
          'color',
          theme === 'dark'
            ? `${EDGE_KIND_COLORS[e.kind] ?? '#64748b'}99`
            : `${EDGE_KIND_COLORS[e.kind] ?? '#94a3b8'}aa`,
        );
      }
    }
    sigma.refresh({ skipIndexation: true });
  }, [theme, colorBy, teamspaceIndexMap, graphData, mode, centerPageId]);

  const toggleLayoutWorker = useCallback(() => {
    const graph = graphRef.current;
    if (!graph || graph.order < 2) return;
    if (fa2Ref.current) {
      if (fa2Ref.current.isRunning()) {
        fa2Ref.current.stop();
        setLayoutRunning(false);
      } else {
        fa2Ref.current.start();
        setLayoutRunning(true);
      }
      return;
    }
    if (typeof Worker !== 'undefined') {
      try {
        const settings = forceAtlas2.inferSettings(graph);
        const fa2 = new FA2Layout(graph, {
          settings: {
            ...settings,
            barnesHutOptimize: true,
            slowDown: 4,
          },
        });
        fa2.start();
        fa2Ref.current = fa2;
        setLayoutRunning(true);
      } catch {
        setLayoutRunning(false);
      }
    }
  }, []);

  const handleZoomIn = () => {
    void sigmaRef.current?.getCamera().zoomIn({ duration: 180 });
  };

  const handleZoomOut = () => {
    void sigmaRef.current?.getCamera().zoomOut({ duration: 180 });
  };

  const handleResetCamera = () => {
    const s = sigmaRef.current;
    const g = graphRef.current;
    if (!s) return;
    if (g && g.order > 0 && g.order <= 4) {
      void s
        .getCamera()
        .animate({ x: 0.5, y: 0.5, ratio: g.order === 1 ? 2.6 : 1.75 }, { duration: 220 });
      return;
    }
    void s.getCamera().reset({ duration: 220 });
  };

  const toggleNodeType = (t: GraphNodeType) => {
    setNodeTypes((prev) =>
      prev.includes(t) ? (prev.length > 1 ? prev.filter((x) => x !== t) : prev) : [...prev, t],
    );
  };

  const toggleEdgeKind = (k: LinkKind) => {
    setEdgeKinds((prev) =>
      prev.includes(k) ? (prev.length > 1 ? prev.filter((x) => x !== k) : prev) : [...prev, k],
    );
  };

  const isLocal = mode === 'local';

  return (
    <div
      data-testid={isLocal ? 'local-graph-drawer' : 'view-graph'}
      className={
        isLocal
          ? 'flex h-full w-full flex-col border-l'
          : 'relative flex h-full w-full flex-col overflow-hidden'
      }
      style={{
        backgroundColor: 'var(--yesson-bg)',
        borderColor: 'var(--yesson-border)',
      }}
    >
      {/* Header Bar */}
      <div
        className="flex shrink-0 items-center justify-between gap-2 border-b px-3 py-2 text-xs"
        style={{ borderColor: 'var(--yesson-border)' }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <Network size={15} className="shrink-0 opacity-75" />
          <span className="font-semibold truncate">
            {isLocal ? t('common.localGraph') : t('graph.knowledgeGraph')}
          </span>
          <span
            data-testid={isLocal ? 'local-graph-stats' : 'graph-stats'}
            className="hidden sm:inline font-mono text-[11px]"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            {t('graph.countNodesCount2Edges', {
              count: formatNumber(graphData.nodes.length, formatPrefs),
              count2: formatNumber(graphData.edges.length, formatPrefs),
            })}
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            data-testid={isLocal ? 'local-graph-toggle-controls' : 'graph-toggle-controls'}
            className={`flex items-center gap-1 rounded border px-2 py-1 text-[11px] cursor-pointer ${
              controlsOpen ? 'yesson-active' : 'yesson-hover'
            }`}
            style={{ borderColor: 'var(--yesson-border)' }}
            onClick={() => setControlsOpen((v) => !v)}
          >
            <SlidersHorizontal size={12} />
            {t('graph.controls')}
          </button>
          {isLocal && onExpandToGlobal && (
            <Tooltip content={t('graph.openGlobalGraph')} asChild>
              <button
                type="button"
                data-testid="local-graph-expand-global"
                aria-label={t('graph.openGlobalGraph')}
                className="rounded p-1 yesson-hover cursor-pointer"
                onClick={onExpandToGlobal}
              >
                <Maximize2 size={13} />
              </button>
            </Tooltip>
          )}
          {isLocal && onClose && (
            <Tooltip content={t('common.closeLocalGraph')} asChild>
              <button
                type="button"
                data-testid="local-graph-close"
                aria-label={t('common.closeLocalGraph')}
                className="rounded p-1 yesson-hover cursor-pointer"
                onClick={onClose}
              >
                <X size={14} />
              </button>
            </Tooltip>
          )}
        </div>
      </div>

      {/* Main Canvas + Floating Controls */}
      <div className="relative flex-1 min-h-0 overflow-hidden">
        {/* Sigma.js WebGL Container */}
        <div
          ref={canvasRef}
          data-testid={isLocal ? 'local-graph-canvas' : 'graph-webgl-canvas'}
          className="h-full w-full"
          style={{ minHeight: isLocal ? 280 : 420 }}
        />

        {/* Graceful Fallback Overlay if WebGL is unavailable in headless environments */}
        {webglError && (
          <div
            data-testid="graph-webgl-fallback"
            className="absolute inset-0 flex flex-col items-center justify-center p-4 text-center text-xs"
            style={{ backgroundColor: 'var(--yesson-bg)' }}
          >
            <p className="mb-2 font-medium opacity-80">
              {t('graph.webGLCanvasFallbackCountNodesCount2', {
                count: graphData.nodes.length,
                count2: graphData.edges.length,
              })}
            </p>
            <div className="flex max-w-md flex-wrap justify-center gap-1.5">
              {graphData.nodes.slice(0, 24).map((n) => (
                <button
                  key={n.id}
                  type="button"
                  data-testid={`graph-fallback-node-${n.id}`}
                  className="rounded-md border px-2 py-1 yesson-hover cursor-pointer"
                  style={{ borderColor: 'var(--yesson-border)' }}
                  onClick={(e) => {
                    if (e.ctrlKey || e.metaKey) onOpenPagePeek(n.id);
                    else onOpenPage(n.id);
                  }}
                >
                  {n.icon} {n.title}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Controls Panel (Notion Glass HUD) */}
        {controlsOpen && (
          <aside
            data-testid={isLocal ? 'local-graph-controls' : 'graph-controls-panel'}
            className="absolute left-3 top-3 z-20 w-[min(256px,calc(100%-1.5rem))] max-h-[calc(100%-4.5rem)] overflow-y-auto rounded-xl border p-3 text-xs space-y-3 backdrop-blur-md"
            style={{
              backgroundColor: 'color-mix(in srgb, var(--yesson-bg-elevated) 88%, transparent)',
              borderColor: 'var(--yesson-border)',
              boxShadow: 'var(--yesson-shadow-popover)',
            }}
          >
            {/* Search Filter */}
            <div className="relative">
              <Search size={12} className="pointer-events-none absolute left-2 top-2 opacity-55" />
              <input
                type="text"
                data-testid={isLocal ? 'local-graph-search' : 'graph-search-input'}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t('graph.filterNodes')}
                className="w-full rounded-md border bg-transparent py-1.5 pl-7 pr-2 text-xs outline-none focus:border-blue-500"
                style={{ borderColor: 'var(--yesson-border)' }}
              />
            </div>

            {/* Local Graph Depth Slider (1..3 hops) & Direction */}
            {isLocal && (
              <div
                className="space-y-2 border-t pt-2"
                style={{ borderColor: 'var(--yesson-border)' }}
              >
                <div className="flex items-center justify-between">
                  <span className="font-medium opacity-75">{t('graph.depth')}</span>
                  <span data-testid="local-graph-depth-value" className="font-mono font-semibold">
                    {t('graph.count', { count: depth })}
                  </span>
                </div>
                <input
                  type="range"
                  data-testid="local-graph-depth-slider"
                  min={1}
                  max={3}
                  step={1}
                  value={depth}
                  onChange={(e) => setDepth(Number(e.target.value))}
                  className="w-full accent-blue-600 cursor-pointer"
                />
                <div className="grid grid-cols-3 gap-1">
                  {(['both', 'incoming', 'outgoing'] as const).map((dir) => (
                    <button
                      key={dir}
                      type="button"
                      data-testid={`local-graph-dir-${dir}`}
                      className={`rounded border py-1 text-[10px] first-letter:uppercase cursor-pointer ${
                        direction === dir ? 'font-medium' : 'yesson-hover'
                      }`}
                      style={
                        direction === dir
                          ? {
                              borderColor: 'var(--yesson-accent)',
                              backgroundColor: 'var(--yesson-accent-subtle)',
                              color: 'var(--yesson-accent)',
                            }
                          : { borderColor: 'var(--yesson-border)' }
                      }
                      onClick={() => setDirection(dir)}
                    >
                      {t(`graph.direction.${dir}`)}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Teamspace Filter */}
            <div
              className="space-y-1 border-t pt-2"
              style={{ borderColor: 'var(--yesson-border)' }}
            >
              <label className="block text-[11px] font-medium opacity-75">
                {t('common.teamspace')}
              </label>
              <Select
                ariaLabel={t('graph.filterGraphByTeamspace')}
                data-testid="graph-teamspace-filter"
                value={selectedTeamspaceId}
                onValueChange={setSelectedTeamspaceId}
                className="h-7 w-full text-xs"
                options={[
                  { value: '', label: t('graph.allTeamspaces') },
                  ...teamspaces.map((ts) => ({
                    value: ts.id,
                    label: `${ts.icon} ${ts.name}`,
                  })),
                ]}
              />
            </div>

            {/* Color Groups */}
            <div
              className="space-y-1 border-t pt-2"
              style={{ borderColor: 'var(--yesson-border)' }}
            >
              <div className="text-[11px] font-medium opacity-75">{t('graph.colorGroups')}</div>
              <div className="grid grid-cols-3 gap-1">
                {(['teamspace', 'type', 'degree'] as const).map((grp) => (
                  <button
                    key={grp}
                    type="button"
                    data-testid={`graph-color-${grp}`}
                    className={`rounded border py-1 text-[10px] first-letter:uppercase cursor-pointer ${
                      colorBy === grp ? 'font-medium' : 'yesson-hover'
                    }`}
                    style={
                      colorBy === grp
                        ? {
                            borderColor: 'var(--yesson-accent)',
                            backgroundColor: 'var(--yesson-accent-subtle)',
                            color: 'var(--yesson-accent)',
                          }
                        : { borderColor: 'var(--yesson-border)' }
                    }
                    onClick={() => setColorBy(grp)}
                  >
                    {t(`graph.colorBy.${grp}`)}
                  </button>
                ))}
              </div>
            </div>

            {/* Orphans Toggle */}
            <div className="border-t pt-2" style={{ borderColor: 'var(--yesson-border)' }}>
              <button
                type="button"
                data-testid="graph-toggle-orphans"
                role="switch"
                aria-checked={includeOrphans}
                className="flex w-full items-center justify-between rounded px-1 py-1 yesson-hover cursor-pointer"
                onClick={() => setIncludeOrphans((v) => !v)}
              >
                <span>
                  {t('graph.showOrphansOrphanCount', { orphanCount: graphData.orphanCount })}
                </span>
                <span
                  className={`flex h-4 w-7 items-center rounded-full px-0.5 transition-colors ${
                    includeOrphans ? 'justify-end' : 'justify-start'
                  }`}
                  style={{
                    backgroundColor: includeOrphans
                      ? 'var(--yesson-accent-bg)'
                      : 'var(--yesson-border-strong)',
                  }}
                >
                  <span className="h-3 w-3 rounded-full bg-white" />
                </span>
              </button>
            </div>

            {/* Node Types */}
            <div
              className="space-y-1 border-t pt-2"
              style={{ borderColor: 'var(--yesson-border)' }}
            >
              <div className="text-[11px] font-medium opacity-75">{t('graph.nodeTypes')}</div>
              <div className="flex flex-wrap gap-1">
                {ALL_NODE_TYPES.map((nodeType) => {
                  const active = nodeTypes.includes(nodeType);
                  return (
                    <button
                      key={nodeType}
                      type="button"
                      data-testid={`graph-node-type-${nodeType}`}
                      className={`rounded border px-2 py-0.5 text-[10px] first-letter:uppercase cursor-pointer ${
                        active ? 'font-medium' : 'opacity-55 hover:opacity-100 yesson-hover'
                      }`}
                      style={
                        active
                          ? {
                              borderColor: 'var(--yesson-accent)',
                              backgroundColor: 'var(--yesson-accent-subtle)',
                              color: 'var(--yesson-accent)',
                            }
                          : { borderColor: 'var(--yesson-border)' }
                      }
                      onClick={() => toggleNodeType(nodeType)}
                    >
                      {t(NODE_TYPE_LABEL_KEYS[nodeType])}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Edge Kinds */}
            <div
              className="space-y-1 border-t pt-2"
              style={{ borderColor: 'var(--yesson-border)' }}
            >
              <div className="text-[11px] font-medium opacity-75">{t('graph.edgeTypes')}</div>
              <div className="flex flex-wrap gap-1">
                {ALL_EDGE_KINDS.map((k) => {
                  const active = edgeKinds.includes(k);
                  return (
                    <button
                      key={k}
                      type="button"
                      data-testid={`graph-edge-kind-${k}`}
                      className={`flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] cursor-pointer ${
                        active ? 'font-medium' : 'opacity-50 hover:opacity-100 yesson-hover'
                      }`}
                      style={
                        active
                          ? {
                              borderColor: 'var(--yesson-accent)',
                              backgroundColor: 'var(--yesson-accent-subtle)',
                            }
                          : { borderColor: 'var(--yesson-border)' }
                      }
                      onClick={() => toggleEdgeKind(k)}
                    >
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: EDGE_KIND_COLORS[k] }}
                      />
                      {t(`graph.edgeKind.${k}`)}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Quick Interactive Node List for Keyboard / Accessible Navigation */}
            {!stressMode && graphData.nodes.length > 0 && (
              <div
                className="space-y-1 border-t pt-2"
                style={{ borderColor: 'var(--yesson-border)' }}
              >
                <div className="text-[11px] font-medium opacity-75">
                  {t('graph.visibleNodesCount', { count: graphData.nodes.length })}
                </div>
                <div className="max-h-32 overflow-y-auto space-y-0.5">
                  {graphData.nodes.slice(0, 40).map((n) => (
                    <button
                      key={n.id}
                      type="button"
                      data-testid={`graph-node-list-item-${n.id}`}
                      className="flex w-full items-center justify-between gap-1 rounded px-1.5 py-1 text-left text-[11px] yesson-hover cursor-pointer"
                      onMouseEnter={() => {
                        if (graphRef.current?.hasNode(n.id)) {
                          hoveredNodeIdRef.current = n.id;
                          hoveredNeighborsRef.current = new Set(graphRef.current.neighbors(n.id));
                          setHoveredNode(n);
                          sigmaRef.current?.refresh({ skipIndexation: true });
                        }
                      }}
                      onMouseLeave={() => {
                        hoveredNodeIdRef.current = null;
                        hoveredNeighborsRef.current = new Set();
                        setHoveredNode(null);
                        sigmaRef.current?.refresh({ skipIndexation: true });
                      }}
                      onClick={(e) => {
                        if (e.ctrlKey || e.metaKey) onOpenPagePeek(n.id);
                        else onOpenPage(n.id);
                      }}
                    >
                      <span className="truncate">
                        {n.icon} {n.title}
                      </span>
                      <span className="shrink-0 font-mono text-[10px] opacity-55">
                        {n.inDegree + n.outDegree}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </aside>
        )}

        {/* Hover 1-Hop Preview Card */}
        {hoveredNode && (
          <div
            data-testid="graph-hover-card"
            className="pointer-events-none absolute right-3 top-3 z-20 w-[min(256px,calc(100%-1.5rem))] rounded-xl border p-3 text-xs space-y-1.5 backdrop-blur-md"
            style={{
              backgroundColor: 'color-mix(in srgb, var(--yesson-bg-elevated) 90%, transparent)',
              borderColor: 'var(--yesson-border)',
              boxShadow: 'var(--yesson-shadow-popover)',
            }}
          >
            <div className="flex items-center gap-1.5">
              <span className="text-base leading-none">{hoveredNode.icon}</span>
              <span className="truncate font-semibold">{hoveredNode.title}</span>
            </div>
            <div className="flex items-center gap-2 text-[10px] opacity-65">
              <span className="inline-block first-letter:uppercase">
                {t(NODE_TYPE_LABEL_KEYS[hoveredNode.type])}
              </span>
              <span>·</span>
              <span>{t('graph.inDegreeIn', { inDegree: hoveredNode.inDegree })}</span>
              <span>·</span>
              <span>{t('graph.outDegreeOut', { outDegree: hoveredNode.outDegree })}</span>
            </div>
            {hoveredNode.snippet && (
              <p className="line-clamp-2 text-[11px] opacity-75 leading-snug">
                {hoveredNode.snippet}
              </p>
            )}
            <div className="pt-0.5 text-[10px] opacity-50">
              {t('graph.clickToOpenCtrlClickFor')}
            </div>
          </div>
        )}

        {/* Bottom-Right Camera & ForceAtlas2 Worker Controls (Notion Glass HUD) */}
        <div
          className="absolute bottom-3 right-3 z-20 flex items-center gap-1 rounded-lg border p-1 backdrop-blur-md"
          style={{
            backgroundColor: 'color-mix(in srgb, var(--yesson-bg-elevated) 88%, transparent)',
            borderColor: 'var(--yesson-border)',
            boxShadow: 'var(--yesson-shadow-popover)',
          }}
        >
          <Tooltip
            content={
              layoutRunning ? t('graph.pauseForceAtlas2Layout') : t('graph.runForceAtlas2Layout')
            }
            side="top"
            asChild
          >
            <button
              type="button"
              data-testid="graph-layout-toggle"
              aria-label={
                layoutRunning ? t('graph.pauseForceAtlas2Layout') : t('graph.runForceAtlas2Layout')
              }
              className="flex h-7 items-center gap-1 rounded px-2 text-[11px] yesson-hover cursor-pointer"
              onClick={toggleLayoutWorker}
            >
              {layoutRunning ? <Pause size={12} /> : <Play size={12} />}
              <span className="hidden sm:inline">
                {layoutRunning ? t('graph.pause') : t('common.layout')}
              </span>
            </button>
          </Tooltip>
          <Tooltip content={t('graph.zoomIn')} side="top" asChild>
            <button
              type="button"
              data-testid="graph-zoom-in"
              aria-label={t('graph.zoomIn')}
              className="flex h-7 w-7 items-center justify-center rounded yesson-hover cursor-pointer"
              onClick={handleZoomIn}
            >
              <ZoomIn size={13} />
            </button>
          </Tooltip>
          <Tooltip content={t('graph.zoomOut')} side="top" asChild>
            <button
              type="button"
              data-testid="graph-zoom-out"
              aria-label={t('graph.zoomOut')}
              className="flex h-7 w-7 items-center justify-center rounded yesson-hover cursor-pointer"
              onClick={handleZoomOut}
            >
              <ZoomOut size={13} />
            </button>
          </Tooltip>
          <Tooltip content={t('graph.resetCamera')} side="top" asChild>
            <button
              type="button"
              data-testid="graph-reset-camera"
              aria-label={t('graph.resetCamera')}
              className="flex h-7 w-7 items-center justify-center rounded yesson-hover cursor-pointer"
              onClick={handleResetCamera}
            >
              <RotateCcw size={13} />
            </button>
          </Tooltip>
        </div>
      </div>
    </div>
  );
}
