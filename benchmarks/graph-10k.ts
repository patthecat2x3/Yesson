import Graph from 'graphology';
import forceAtlas2 from 'graphology-layout-forceatlas2';

const NODE_COUNT = 10_000;
const EDGE_COUNT = 50_000;
const EDGE_KINDS = ['wikilink', 'mention', 'relation', 'synced_block'] as const;

function nextRandFactory(initialSeed = 0x5f3759df): () => number {
  let seed = initialSeed;
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * p));
  return sorted[idx] ?? 0;
}

function main() {
  const rand = nextRandFactory();
  const buildStart = performance.now();

  const graph = new Graph({ multi: false, allowSelfLoops: false, type: 'directed' });
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));

  for (let i = 0; i < NODE_COUNT; i += 1) {
    const r = Math.sqrt(i + 1) * 12;
    const angle = i * goldenAngle;
    graph.addNode(`n-${i}`, {
      label: `Page ${i + 1}`,
      x: Math.cos(angle) * r,
      y: Math.sin(angle) * r,
      size: 3,
      color: '#3b82f6',
    });
  }

  let edgesAdded = 0;
  let attempts = 0;
  while (edgesAdded < EDGE_COUNT && attempts < EDGE_COUNT * 4) {
    attempts += 1;
    const src = Math.floor(rand() * NODE_COUNT);
    let tgt =
      rand() < 0.7 ? (src + 1 + Math.floor(rand() * 40)) % NODE_COUNT : Math.floor(rand() * 250);
    if (tgt === src) tgt = (src + 1) % NODE_COUNT;
    const sKey = `n-${src}`;
    const tKey = `n-${tgt}`;
    if (!graph.hasEdge(sKey, tKey)) {
      graph.addEdgeWithKey(`e-${edgesAdded}`, sKey, tKey, {
        kind: EDGE_KINDS[edgesAdded % EDGE_KINDS.length],
      });
      edgesAdded += 1;
    }
  }

  const buildMs = performance.now() - buildStart;

  // 1. ForceAtlas2 Barnes-Hut layout step benchmark
  const fa2Start = performance.now();
  const settings = forceAtlas2.inferSettings(graph);
  forceAtlas2.assign(graph, {
    iterations: 5,
    settings: {
      ...settings,
      barnesHutOptimize: true,
    },
  });
  const fa2Ms = performance.now() - fa2Start;

  // 2. Local 1..3-hop BFS neighborhood query benchmark
  const bfsTimings: number[] = [];
  for (let trial = 0; trial < 20; trial += 1) {
    const center = `n-${trial * 137}`;
    const t0 = performance.now();
    const visited = new Set<string>([center]);
    let frontier = [center];
    for (let hop = 0; hop < 3 && frontier.length > 0; hop += 1) {
      const next: string[] = [];
      for (const id of frontier) {
        for (const nb of graph.neighbors(id)) {
          if (!visited.has(nb)) {
            visited.add(nb);
            next.push(nb);
          }
        }
      }
      frontier = next;
    }
    bfsTimings.push(performance.now() - t0);
  }
  bfsTimings.sort((a, b) => a - b);
  const bfsP95 = percentile(bfsTimings, 0.95);

  // 3. Simulated 60-frame camera pan/zoom viewport transform + culling pass over 10k nodes
  const xs = new Float32Array(NODE_COUNT);
  const ys = new Float32Array(NODE_COUNT);
  let idx = 0;
  graph.forEachNode((_node, attrs) => {
    xs[idx] = Number(attrs['x'] ?? 0);
    ys[idx] = Number(attrs['y'] ?? 0);
    idx += 1;
  });

  const frameTimes: number[] = [];
  for (let frame = 0; frame < 60; frame += 1) {
    const t0 = performance.now();
    const camX = Math.cos(frame * 0.1) * 400;
    const camY = Math.sin(frame * 0.1) * 400;
    const invScale = 1 / (0.8 + (frame % 20) * 0.05);
    let visibleCount = 0;
    for (let i = 0; i < NODE_COUNT; i += 1) {
      const sx = (xs[i]! - camX) * invScale;
      const sy = (ys[i]! - camY) * invScale;
      if (sx >= -960 && sx <= 960 && sy >= -540 && sy <= 540) {
        visibleCount += 1;
      }
    }
    if (visibleCount < 0) throw new Error('unreachable');
    frameTimes.push(performance.now() - t0);
  }
  frameTimes.sort((a, b) => a - b);
  const frameAvg = frameTimes.reduce((a, b) => a + b, 0) / frameTimes.length;
  const frameP95 = percentile(frameTimes, 0.95);
  const effectiveFps = 1000 / Math.max(frameAvg, 0.1);

  console.log('=== Yesson Graph 10k/50k Benchmark (P-M02-03) ===');
  console.log(`Nodes: ${graph.order.toLocaleString()} | Edges: ${graph.size.toLocaleString()}`);
  console.log(`Graphology build + spiral init : ${buildMs.toFixed(2)} ms`);
  console.log(`ForceAtlas2 (5 BH iterations)  : ${fa2Ms.toFixed(2)} ms`);
  console.log(`3-hop local BFS P95            : ${bfsP95.toFixed(2)} ms`);
  console.log(
    `Pan/Zoom viewport pass avg/P95 : ${frameAvg.toFixed(2)} ms / ${frameP95.toFixed(2)} ms`,
  );
  console.log(
    `Budget check (>= 30 FPS / <= 33.3ms P95): ${frameP95 <= 33.3 ? 'PASS' : 'FAIL'} (${Math.min(999, effectiveFps).toFixed(0)} FPS ceiling)`,
  );

  if (graph.order !== NODE_COUNT || graph.size !== EDGE_COUNT) {
    console.error(`Expected ${NODE_COUNT} nodes and ${EDGE_COUNT} edges`);
    process.exit(1);
  }
  if (frameP95 > 33.3) {
    console.error(`Frame P95 ${frameP95.toFixed(2)}ms exceeded 33.3ms (30 FPS) budget`);
    process.exit(1);
  }
}

main();
