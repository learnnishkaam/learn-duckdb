import type { TraceStep, VizRow, VizTable } from '../../engine/queryTracer';

export type Tone = 'a' | 'b' | 'c' | 'neutral';

export interface SceneCell {
  col: string;
  text: string;
  oldText?: string;
  isNull: boolean;
  isHighlight: boolean;
  isUpdated: boolean;
  keyBadge?: number; // 0..5 jewel color index for join keys
  width: number;
}

export interface SceneNode {
  key: string;
  kind: 'zone' | 'slab' | 'row' | 'seg' | 'slot' | 'token' | 'op';
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
  tone: Tone;
  groups: string[];
  delay: number;
  enterFrom?: string;
  enterMode?: 'drop' | 'rise' | 'pop';
  // Zone / Slab fields
  label?: string;
  sublabel?: string;
  slabKind?: 'table' | 'result' | 'aside';
  columns?: { name: string; width: number; isHighlight: boolean; tone?: Tone }[];
  // Row / Seg fields
  status?: 'idle' | 'match' | 'out' | 'nomatch' | 'inserted' | 'deleted' | 'updated';
  segPos?: 'single' | 'first' | 'last';
  isNullSeg?: boolean;
  cells?: SceneCell[];
  // Bucket Slot fields
  slotTitle?: string;
  slotCount?: string;
  slotOk?: boolean;
  // Flying Token fields
  tokenText?: string;
  tokenOk?: boolean;
  // Operator Plan Node fields
  opName?: string;
  opIndex?: number;
}

export interface SceneLink {
  key: string;
  kind: 'match' | 'trace' | 'feed';
  fromKey: string;
  fromSide: 'l' | 'r' | 't' | 'b';
  toKey: string;
  toSide: 'l' | 'r' | 't' | 'b';
  bend: number;
  arrow: boolean;
  draw: boolean;
  delay: number;
  hoverOnly: boolean;
  groups: string[];
}

export interface SceneCallout {
  key: string;
  anchorKey: string;
  side: 'l' | 'r';
  text: string;
  tone: 'ok' | 'warn' | 'info';
  delay: number;
  groups: string[];
}

export interface SceneFrame {
  nodes: SceneNode[];
  links: SceneLink[];
  callouts: SceneCallout[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
}

const MAX_SCENE_ROWS = 12;
const MAX_SCENE_COLS = 5;
const ZONE_PAD_X = 18;
const ZONE_PAD_TOP = 42;
const ZONE_PAD_BOTTOM = 18;
const SLAB_HEADER_H = 44;
const COL_HEADER_H = 26;
const ROW_H = 30;
const ROW_PITCH = 36;
const ROW_INSET = 12;
const TABLE_GAP_X = 64;
const ZONE_GAP_X = 68;
const SLOT_H = 40;
const SLOT_GAP = 8;

export function hashKeyBadge(val: unknown): number {
  if (typeof val === 'number' && Number.isFinite(val)) {
    return Math.abs(Math.trunc(val)) % 6;
  }
  const str = String(val ?? '');
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = (h * 31 + str.charCodeAt(i)) | 0;
  }
  return Math.abs(h) % 6;
}

function formatVal(val: unknown): string {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'object') return JSON.stringify(val);
  const s = String(val);
  return s.length > 18 ? s.slice(0, 17) + '…' : s;
}

function pickColumns(table: VizTable, maxCols = MAX_SCENE_COLS): string[] {
  if (table.columns.length <= maxCols) return table.columns;
  // Prioritize highlighted columns first so important columns are always visible
  const hl = new Set(table.highlightedColumns || []);
  const prioritized = [
    ...table.columns.filter(c => hl.has(c)),
    ...table.columns.filter(c => !hl.has(c)),
  ];
  return prioritized.slice(0, maxCols);
}

function measureColumnWidths(table: VizTable, cols: string[], rows: VizRow[]): number[] {
  return cols.map(col => {
    const shortHeader = col.includes('.') ? col.split('.').pop() || col : col;
    let maxLen = shortHeader.length;
    for (const r of rows) {
      const len = formatVal(r.values[col]).length;
      if (len > maxLen) maxLen = len;
    }
    return Math.min(136, Math.max(60, maxLen * 8 + 20));
  });
}

function mapRowStatus(
  status: VizRow['status'],
  stepId: TraceStep['id']
): SceneNode['status'] {
  switch (status) {
    case 'pass':
      return 'match';
    case 'fail':
      return stepId === 'JOIN' ? 'nomatch' : 'out';
    case 'inserted':
      return 'inserted';
    case 'deleted':
      return 'deleted';
    case 'updated':
      return 'updated';
    default:
      return 'idle';
  }
}

export function compileStepToScene(step: TraceStep): SceneFrame {
  const nodes: SceneNode[] = [];
  const links: SceneLink[] = [];
  const callouts: SceneCallout[] = [];

  const sourceTables = step.sourceTables || [];
  const resultTable = step.resultTable;
  const buckets = step.buckets || [];

  // Map every source row key -> list of groups it participates in (for cross-panel hover)
  const sourceRowGroups = new Map<string, Set<string>>();
  const addGroup = (nodeKey: string, group: string) => {
    let set = sourceRowGroups.get(nodeKey);
    if (!set) {
      set = new Set();
      sourceRowGroups.set(nodeKey, set);
    }
    set.add(group);
  };

  // Register groups from joinLinks
  for (const jl of step.joinLinks || []) {
    const g = `j:${jl.leftTableId}:${jl.leftRid}+${jl.rightTableId}:${jl.rightRid}`;
    addGroup(`row:${jl.leftTableId}:${jl.leftRid}`, g);
    addGroup(`row:${jl.rightTableId}:${jl.rightRid}`, g);
  }

  // Register groups from buckets
  const primarySrcId = sourceTables[0]?.id || '';
  for (const b of buckets) {
    const g = `b:${b.groupKey}`;
    for (const mr of b.memberRids) {
      if (mr.includes('|') && sourceTables.length >= 2) {
        const [l, r] = mr.split('|');
        if (l && l !== 'null') addGroup(`row:${sourceTables[0].id}:${l}`, g);
        if (r && r !== 'null') addGroup(`row:${sourceTables[1].id}:${r}`, g);
      } else if (primarySrcId) {
        addGroup(`row:${primarySrcId}:${mr}`, g);
      }
    }
  }

  // Register groups from resultTable rows
  const resRowsLimited = resultTable ? resultTable.rows.slice(0, MAX_SCENE_ROWS) : [];
  for (const rRow of resRowsLimited) {
    const g = `r:${rRow.rid}`;
    for (const [srcId, rids] of Object.entries(rRow.sourceRids)) {
      for (const rid of rids) {
        addGroup(`row:${srcId}:${rid}`, g);
      }
    }
  }

  // Track source row keys present in scene so we only attach valid enterFrom/links
  const presentRowKeys = new Set<string>();
  const sourceRowLookup = new Map<string, VizRow>();

  // ── 1. DATABASE ZONE (Left) ──────────────────────────────────────────────
  let curDbX = ZONE_PAD_X;
  const dbContentTop = ZONE_PAD_TOP;
  let dbMaxBottom = dbContentTop;

  sourceTables.forEach((tbl, tIdx) => {
    const tone: Tone = tIdx === 0 ? 'a' : 'b';
    const visRows = tbl.rows.slice(0, MAX_SCENE_ROWS);
    const visCols = pickColumns(tbl);
    const colWidths = measureColumnWidths(tbl, visCols, visRows);
    const innerW = colWidths.reduce((a, b) => a + b, 0);
    const slabW = Math.max(210, innerW + ROW_INSET * 2);
    const slabH = SLAB_HEADER_H + COL_HEADER_H + Math.max(1, visRows.length) * ROW_PITCH + 12;

    const hlCols = new Set(tbl.highlightedColumns || []);
    const joinKeyCol = tIdx === 0 ? step.joinLeftCol : step.joinRightCol;
    const tblDelay = tIdx * 60;

    nodes.push({
      key: `slab:${tbl.id}`,
      kind: 'slab',
      slabKind: 'table',
      x: curDbX,
      y: dbContentTop,
      w: slabW,
      h: slabH,
      z: 2,
      tone,
      groups: [],
      delay: tblDelay,
      enterMode: 'drop',
      label: tbl.label,
      sublabel:
        tbl.totalRowCount && tbl.totalRowCount > visRows.length
          ? `${visRows.length}/${tbl.totalRowCount} rows`
          : `${visRows.length} ${visRows.length === 1 ? 'row' : 'rows'}`,
      columns: visCols.map((c, ci) => ({
        name: c.includes('.') ? c.split('.').pop() || c : c,
        width: colWidths[ci],
        isHighlight: hlCols.has(c) || Array.from(hlCols).some(h => c.endsWith(`.${h}`)),
        tone,
      })),
    });

    let failCallouts = 0;
    let passCallouts = 0;

    visRows.forEach((row, rIdx) => {
      const rowKey = `row:${tbl.id}:${row.rid}`;
      presentRowKeys.add(rowKey);
      sourceRowLookup.set(rowKey, row);

      const groupsSet = sourceRowGroups.get(rowKey) || new Set<string>();
      const groups = [rowKey, ...Array.from(groupsSet)];
      const mappedStatus = mapRowStatus(row.status, step.id);

      const rowY = dbContentTop + SLAB_HEADER_H + COL_HEADER_H + rIdx * ROW_PITCH + 3;
      const cells: SceneCell[] = visCols.map((col, ci) => {
        const raw = row.values[col];
        const isNull = raw === null || raw === undefined;
        const isJoinKey =
          Boolean(joinKeyCol) && (col === joinKeyCol || col.endsWith(`.${joinKeyCol}`));
        const isHl = hlCols.has(col) || Array.from(hlCols).some(h => col.endsWith(`.${h}`));
        return {
          col,
          text: formatVal(raw),
          isNull,
          isHighlight: isHl,
          isUpdated: false,
          keyBadge: isJoinKey && !isNull ? hashKeyBadge(raw) : undefined,
          width: colWidths[ci],
        };
      });

      nodes.push({
        key: rowKey,
        kind: 'row',
        x: curDbX + ROW_INSET,
        y: rowY,
        w: slabW - ROW_INSET * 2,
        h: ROW_H,
        z: 6,
        tone,
        groups,
        delay: tblDelay + rIdx * 28,
        enterMode: 'rise',
        status:
          mappedStatus === 'idle' &&
          (step.id === 'SELECT' || step.id === 'ORDER BY' || step.id === 'LIMIT') &&
          groupsSet.size > 0
            ? 'match'
            : mappedStatus,
        cells,
      });

      // Add crisp predicate / unmatched callouts (capped so canvas never clutters)
      if (step.id === 'WHERE') {
        if (row.status === 'fail' && failCallouts < 2) {
          failCallouts++;
          callouts.push({
            key: `co:where-fail:${rowKey}`,
            anchorKey: rowKey,
            side: 'r',
            text: 'dropped ✗',
            tone: 'warn',
            delay: 520 + failCallouts * 90,
            groups,
          });
        } else if (row.status === 'pass' && passCallouts < 2) {
          passCallouts++;
          callouts.push({
            key: `co:where-pass:${rowKey}`,
            anchorKey: rowKey,
            side: 'r',
            text: 'kept ✓',
            tone: 'ok',
            delay: 460 + passCallouts * 90,
            groups,
          });
        }
      } else if (step.id === 'JOIN' && row.status === 'fail' && failCallouts < 1) {
        failCallouts++;
        callouts.push({
          key: `co:join-drop:${rowKey}`,
          anchorKey: rowKey,
          side: tIdx === 0 ? 'l' : 'r',
          text: 'no match → dropped',
          tone: 'warn',
          delay: 560,
          groups,
        });
      }
    });

    dbMaxBottom = Math.max(dbMaxBottom, dbContentTop + slabH);
    curDbX += slabW + (tIdx < sourceTables.length - 1 ? TABLE_GAP_X : 0);
  });

  const hasDbZone = sourceTables.length > 0;
  const dbZoneW = hasDbZone ? curDbX + ZONE_PAD_X : 0;
  const dbZoneH = hasDbZone ? dbMaxBottom + ZONE_PAD_BOTTOM : 0;

  if (hasDbZone) {
    nodes.push({
      key: 'zone:db',
      kind: 'zone',
      x: 0,
      y: 0,
      w: dbZoneW,
      h: dbZoneH,
      z: 0,
      tone: 'neutral',
      groups: [],
      delay: 0,
      label: 'DATABASE',
    });
  }

  // ── 2. JOIN MATCH CORDS (Table A ↔ Table B) ──────────────────────────────
  if (step.joinLinks && step.joinLinks.length > 0 && sourceTables.length >= 2) {
    const seenLinks = new Set<string>();
    step.joinLinks.forEach((jl, idx) => {
      const fromKey = `row:${jl.leftTableId}:${jl.leftRid}`;
      const toKey = `row:${jl.rightTableId}:${jl.rightRid}`;
      if (!presentRowKeys.has(fromKey) || !presentRowKeys.has(toKey)) return;
      const lkKey = `match:${fromKey}->${toKey}`;
      if (seenLinks.has(lkKey)) return;
      seenLinks.add(lkKey);

      const g = `j:${jl.leftTableId}:${jl.leftRid}+${jl.rightTableId}:${jl.rightRid}`;
      const rGroups = [
        g,
        fromKey,
        toKey,
        ...Array.from(sourceRowGroups.get(fromKey) || []),
        ...Array.from(sourceRowGroups.get(toKey) || []),
      ];

      links.push({
        key: lkKey,
        kind: 'match',
        fromKey,
        fromSide: 'r',
        toKey,
        toSide: 'l',
        bend: 34,
        arrow: false,
        draw: true,
        delay: 260 + Math.min(idx * 35, 280),
        hoverOnly: false,
        groups: rGroups,
      });
    });
  }

  // ── 1B. EXECUTION PLAN ZONE (for CTEs, Window Functions, Subqueries) ─────
  const explainOps = step.explainOps || [];
  const hasPlanZone = !hasDbZone && explainOps.length > 0;
  let planZoneW = 0;

  if (hasPlanZone) {
    const uniqueOps = explainOps.slice(0, 8);
    const opW = 220;
    const opH = 38;
    const opGap = 22;
    planZoneW = opW + ZONE_PAD_X * 2;
    const planZoneH = ZONE_PAD_TOP + uniqueOps.length * opH + Math.max(0, uniqueOps.length - 1) * opGap + ZONE_PAD_BOTTOM;

    nodes.push({
      key: 'zone:plan',
      kind: 'zone',
      x: 0,
      y: 0,
      w: planZoneW,
      h: planZoneH,
      z: 0,
      tone: 'neutral',
      groups: [],
      delay: 0,
      label: 'DUCKDB PLAN',
    });

    uniqueOps.forEach((op, idx) => {
      const opKey = `op:${idx}`;
      const opY = ZONE_PAD_TOP + idx * (opH + opGap);
      nodes.push({
        key: opKey,
        kind: 'op',
        x: ZONE_PAD_X,
        y: opY,
        w: opW,
        h: opH,
        z: 6,
        tone: idx === uniqueOps.length - 1 ? 'a' : 'neutral',
        groups: ['plan'],
        delay: idx * 70,
        enterMode: 'drop',
        opName: op.replace(/_/g, ' '),
        opIndex: idx + 1,
      });

      if (idx > 0) {
        links.push({
          key: `plan:${idx - 1}->${idx}`,
          kind: 'match',
          fromKey: `op:${idx - 1}`,
          fromSide: 'b',
          toKey: opKey,
          toSide: 't',
          bend: 10,
          arrow: true,
          draw: true,
          delay: idx * 70,
          hoverOnly: false,
          groups: ['plan'],
        });
      }
    });
  }

  // ── 3. QUERY RESULT ZONE (Right: GROUP BY Buckets + Result Table) ────────
  const hasRightZone = buckets.length > 0 || Boolean(resultTable);
  const resZoneX = hasDbZone ? dbZoneW + ZONE_GAP_X : hasPlanZone ? planZoneW + ZONE_GAP_X : 0;
  let curResY = ZONE_PAD_TOP;
  let resInnerMaxW = 280;

  // 3A. GROUP BY / HAVING Dashed Aside Slab
  if (buckets.length > 0) {
    const visBuckets = buckets.slice(0, 8);
    const bucketSlabW = 340;
    const bucketSlabH = 42 + visBuckets.length * (SLOT_H + SLOT_GAP) + 12;
    resInnerMaxW = Math.max(resInnerMaxW, bucketSlabW);

    nodes.push({
      key: 'slab:buckets',
      kind: 'slab',
      slabKind: 'aside',
      x: resZoneX + ZONE_PAD_X,
      y: curResY,
      w: bucketSlabW,
      h: bucketSlabH,
      z: 2,
      tone: 'c',
      groups: [],
      delay: 140,
      enterMode: 'drop',
      label: step.id === 'HAVING' ? 'HAVING FILTER' : 'GROUP BY BUCKETS',
      sublabel: `${visBuckets.length} groups`,
    });

    let tokOrder = 0;
    visBuckets.forEach((bucket, bIdx) => {
      const slotKey = `slot:${bucket.groupKey}`;
      const slotY = curResY + 42 + bIdx * (SLOT_H + SLOT_GAP);
      const slotX = resZoneX + ZONE_PAD_X + ROW_INSET;
      const slotW = bucketSlabW - ROW_INSET * 2;
      const bucketGroup = `b:${bucket.groupKey}`;

      // Collect all groups tied to member rows
      const memberKeys: string[] = [];
      for (const mr of bucket.memberRids) {
        const cleanRid = mr.includes('|') ? mr.split('|')[0] : mr;
        const rk = `row:${primarySrcId}:${cleanRid}`;
        if (presentRowKeys.has(rk)) memberKeys.push(rk);
      }

      const slotGroups = [bucketGroup, slotKey, ...memberKeys];
      // Also link to matching result row group
      for (const rRow of resRowsLimited) {
        const matches = Object.entries(bucket.groupValues).every(
          ([k, val]) => rRow.values[k] === val
        );
        if (matches) slotGroups.push(`r:${rRow.rid}`);
      }

      nodes.push({
        key: slotKey,
        kind: 'slot',
        x: slotX,
        y: slotY,
        w: slotW,
        h: SLOT_H,
        z: 5,
        tone: 'c',
        groups: slotGroups,
        delay: 180 + bIdx * 50,
        enterMode: 'rise',
        slotTitle: bucket.groupKey,
        slotCount: bucket.passedHaving ? `${bucket.memberRids.length} rows` : 'dropped',
        slotOk: bucket.passedHaving,
      });

      // Flying tokens from source rows into this bucket slot!
      const maxTokens = Math.min(memberKeys.length, 4);
      for (let ti = 0; ti < maxTokens; ti++) {
        const srcKey = memberKeys[ti];
        const srcRow = sourceRowLookup.get(srcKey);
        const tokW = 46;
        const tokX = slotX + slotW - (maxTokens - ti) * (tokW + 5) - 6;
        const tokY = slotY + 7;
        const valPreview = srcRow
          ? formatVal(Object.values(srcRow.values)[1] ?? Object.values(srcRow.values)[0]).slice(0, 6)
          : `#${ti}`;

        nodes.push({
          key: `tok:${bucket.groupKey}:${srcKey}`,
          kind: 'token',
          x: tokX,
          y: tokY,
          w: tokW,
          h: 26,
          z: 8,
          tone: 'a',
          groups: slotGroups,
          delay: 220 + tokOrder * 55,
          enterFrom: srcKey,
          tokenText: valPreview,
          tokenOk: bucket.passedHaving,
        });
        tokOrder++;
      }
    });

    curResY += bucketSlabH + 22;
  }

  // 3B. Result / Joined / DML Output Slab
  if (resultTable) {
    const isGluedJoin =
      step.id === 'JOIN' &&
      step.joinSplitIndex !== undefined &&
      step.joinSplitIndex > 0 &&
      step.joinSplitIndex < resultTable.columns.length;

    const visCols = isGluedJoin
      ? [
          ...resultTable.columns.slice(0, Math.min(2, step.joinSplitIndex!)),
          ...resultTable.columns.slice(
            step.joinSplitIndex!,
            step.joinSplitIndex! + Math.min(2, resultTable.columns.length - step.joinSplitIndex!)
          ),
        ]
      : pickColumns(resultTable, MAX_SCENE_COLS);

    const gluedLeftCount = isGluedJoin ? Math.min(2, step.joinSplitIndex!) : 0;
    const colWidths = measureColumnWidths(resultTable, visCols, resRowsLimited);
    const innerW = colWidths.reduce((a, b) => a + b, 0);
    const slabW = Math.max(resInnerMaxW, innerW + ROW_INSET * 2 + (isGluedJoin ? 4 : 0));
    const slabH =
      SLAB_HEADER_H + COL_HEADER_H + Math.max(1, resRowsLimited.length) * ROW_PITCH + 12;
    resInnerMaxW = Math.max(resInnerMaxW, slabW);

    const slabX = resZoneX + ZONE_PAD_X;

    nodes.push({
      key: `slab:${resultTable.id}`,
      kind: 'slab',
      slabKind: 'result',
      x: slabX,
      y: curResY,
      w: slabW,
      h: slabH,
      z: 2,
      tone: 'neutral',
      groups: [],
      delay: 180,
      enterMode: 'drop',
      label: resultTable.label,
      sublabel:
        resultTable.totalRowCount && resultTable.totalRowCount > resRowsLimited.length
          ? `${resRowsLimited.length}/${resultTable.totalRowCount} rows`
          : `${resRowsLimited.length} ${resRowsLimited.length === 1 ? 'row' : 'rows'}`,
      columns: visCols.map((c, ci) => ({
        name: c.includes('.') ? c.split('.').pop() || c : c,
        width: colWidths[ci],
        isHighlight: false,
        tone: isGluedJoin
          ? ci < gluedLeftCount
            ? 'a'
            : 'b'
          : step.resultColTones?.[ci] ?? (buckets.length > 0 && ci > 0 ? 'c' : undefined),
      })),
    });

    let dmlCallouts = 0;

    resRowsLimited.forEach((rRow, rIdx) => {
      const rowY = curResY + SLAB_HEADER_H + COL_HEADER_H + rIdx * ROW_PITCH + 3;
      const rowGroup = `r:${rRow.rid}`;

      // Gather source keys that produced this output row
      const srcEntries = Object.entries(rRow.sourceRids).filter(([, rids]) => rids.length > 0);
      const srcKeys: string[] = [];
      for (const [sId, rids] of srcEntries) {
        for (const r of rids) {
          const k = `row:${sId}:${r}`;
          if (presentRowKeys.has(k)) srcKeys.push(k);
        }
      }

      // Check if matching a bucket slot
      const matchedBucket = buckets.find(b =>
        Object.entries(b.groupValues).every(([k, val]) => rRow.values[k] === val)
      );
      const bucketSlotKey = matchedBucket ? `slot:${matchedBucket.groupKey}` : undefined;

      const allGroups = [
        rowGroup,
        ...srcKeys,
        ...(matchedBucket ? [`b:${matchedBucket.groupKey}`, bucketSlotKey!] : []),
      ];
      if (srcEntries.length >= 2) {
        const [lId, lRids] = srcEntries[0];
        const [rId, rRids] = srcEntries[1];
        if (lRids[0] && rRids[0]) {
          allGroups.push(`j:${lId}:${lRids[0]}+${rId}:${rRids[0]}`);
        }
      }

      const mappedStatus = mapRowStatus(rRow.status, step.id);

      if (isGluedJoin) {
        // Two physically glued halves (coral Left + teal Right) flying from each source table!
        const leftCols = visCols.slice(0, gluedLeftCount);
        const rightCols = visCols.slice(gluedLeftCount);
        const leftW = colWidths.slice(0, gluedLeftCount).reduce((a, b) => a + b, 0);
        const rightW = slabW - ROW_INSET * 2 - leftW - 2;

        const leftSrcKey =
          sourceTables[0] && rRow.sourceRids[sourceTables[0].id]?.[0]
            ? `row:${sourceTables[0].id}:${rRow.sourceRids[sourceTables[0].id][0]}`
            : undefined;
        const rightSrcKey =
          sourceTables[1] && rRow.sourceRids[sourceTables[1].id]?.[0]
            ? `row:${sourceTables[1].id}:${rRow.sourceRids[sourceTables[1].id][0]}`
            : undefined;

        const leftSegKey = `seg:${rRow.rid}:L`;
        const rightSegKey = `seg:${rRow.rid}:R`;

        nodes.push({
          key: leftSegKey,
          kind: 'seg',
          segPos: 'first',
          x: slabX + ROW_INSET,
          y: rowY,
          w: leftW,
          h: ROW_H,
          z: 7,
          tone: 'a',
          groups: allGroups,
          delay: 240 + rIdx * 45,
          enterFrom: leftSrcKey && presentRowKeys.has(leftSrcKey) ? leftSrcKey : undefined,
          status: 'match',
          isNullSeg: !leftSrcKey,
          cells: leftCols.map((col, ci) => {
            const raw = rRow.values[col];
            return {
              col,
              text: formatVal(raw),
              isNull: raw === null || raw === undefined,
              isHighlight: false,
              isUpdated: false,
              width: colWidths[ci],
            };
          }),
        });

        nodes.push({
          key: rightSegKey,
          kind: 'seg',
          segPos: 'last',
          x: slabX + ROW_INSET + leftW + 2,
          y: rowY,
          w: rightW,
          h: ROW_H,
          z: 7,
          tone: 'b',
          groups: allGroups,
          delay: 240 + rIdx * 45 + 70,
          enterFrom: rightSrcKey && presentRowKeys.has(rightSrcKey) ? rightSrcKey : undefined,
          status: 'match',
          isNullSeg: !rightSrcKey,
          cells: rightCols.map((col, ci) => {
            const raw = rRow.values[col];
            return {
              col,
              text: formatVal(raw),
              isNull: raw === null || raw === undefined,
              isHighlight: false,
              isUpdated: false,
              width: colWidths[gluedLeftCount + ci],
            };
          }),
        });

        // Hover provenance threads from source rows into glued result row
        // Only Table B (rightmost) gets clean ambient cords across the open gap; Table A is hoverOnly so lines never cross Table B text!
        if (leftSrcKey && presentRowKeys.has(leftSrcKey)) {
          links.push({
            key: `trace:${leftSrcKey}->${leftSegKey}`,
            kind: 'trace',
            fromKey: leftSrcKey,
            fromSide: 'r',
            toKey: leftSegKey,
            toSide: 'l',
            bend: 58,
            arrow: true,
            draw: false,
            delay: 0,
            hoverOnly: true,
            groups: allGroups,
          });
        }
        if (rightSrcKey && presentRowKeys.has(rightSrcKey)) {
          links.push({
            key: `trace:${rightSrcKey}->${leftSegKey}`,
            kind: 'trace',
            fromKey: rightSrcKey,
            fromSide: 'r',
            toKey: leftSegKey,
            toSide: 'l',
            bend: 52,
            arrow: true,
            draw: false,
            delay: 0,
            hoverOnly: rIdx >= 8,
            groups: allGroups,
          });
        }
      } else {
        // Single result row (flies from source row or collapses from GROUP BY bucket!)
        const resKey = `res:${rRow.rid}`;
        const enterFrom = bucketSlotKey
          ? bucketSlotKey
          : srcKeys[0];
        const extraDelay = bucketSlotKey ? 280 : 0;

        nodes.push({
          key: resKey,
          kind: 'seg',
          segPos: 'single',
          x: slabX + ROW_INSET,
          y: rowY,
          w: slabW - ROW_INSET * 2,
          h: ROW_H,
          z: 7,
          tone: buckets.length > 0 ? 'c' : 'a',
          groups: allGroups,
          delay: 240 + rIdx * 42 + extraDelay,
          enterFrom,
          status: mappedStatus === 'idle' ? 'match' : mappedStatus,
          cells: visCols.map((col, ci) => {
            const raw = rRow.values[col];
            const isUpdated = rRow.status === 'updated' && Boolean(rRow.updatedCols?.includes(col));
            return {
              col,
              text: formatVal(raw),
              oldText: isUpdated && rRow.oldValues ? formatVal(rRow.oldValues[col]) : undefined,
              isNull: raw === null || raw === undefined,
              isHighlight: false,
              isUpdated,
              width: colWidths[ci],
            };
          }),
        });

        // Provenance cords from source rows (or bucket) into this result row
        if (bucketSlotKey) {
          links.push({
            key: `trace:${bucketSlotKey}->${resKey}`,
            kind: 'trace',
            fromKey: bucketSlotKey,
            fromSide: 'r',
            toKey: resKey,
            toSide: 'r',
            bend: 38,
            arrow: true,
            draw: true,
            delay: 360 + rIdx * 40,
            hoverOnly: false,
            groups: allGroups,
          });
        } else {
          const rightmostTableId = sourceTables[sourceTables.length - 1]?.id;
          for (const sk of srcKeys) {
            // Never draw ambient cords across an intermediate table — only the rightmost source table gets ambient cords across the open gap!
            const isFromRightmost = sourceTables.length === 1 || sk.startsWith(`row:${rightmostTableId}:`);
            links.push({
              key: `trace:${sk}->${resKey}`,
              kind: 'trace',
              fromKey: sk,
              fromSide: 'r',
              toKey: resKey,
              toSide: 'l',
              bend: 52,
              arrow: true,
              draw: isFromRightmost && rIdx < 8,
              delay: 280 + rIdx * 35,
              hoverOnly: !isFromRightmost || rIdx >= 8,
              groups: allGroups,
            });
          }
        }

        // DML Callout Pills
        if (
          (rRow.status === 'updated' || rRow.status === 'inserted' || rRow.status === 'deleted') &&
          dmlCallouts < 3
        ) {
          dmlCallouts++;
          callouts.push({
            key: `co:dml:${resKey}`,
            anchorKey: resKey,
            side: 'r',
            text:
              rRow.status === 'inserted'
                ? '+ row inserted'
                : rRow.status === 'deleted'
                ? '✕ row deleted'
                : '~ cell updated',
            tone: rRow.status === 'deleted' ? 'warn' : 'ok',
            delay: 480 + dmlCallouts * 80,
            groups: allGroups,
          });
        }
      }
    });

    // Connect final DuckDB plan operator to result slab
    if (hasPlanZone && explainOps.length > 0) {
      const lastOpIdx = Math.min(explainOps.length, 8) - 1;
      links.push({
        key: `plan-out:${lastOpIdx}->result`,
        kind: 'trace',
        fromKey: `op:${lastOpIdx}`,
        fromSide: 'r',
        toKey: `slab:${resultTable.id}`,
        toSide: 'l',
        bend: 48,
        arrow: true,
        draw: true,
        delay: 360,
        hoverOnly: false,
        groups: ['plan'],
      });
    }

    curResY += slabH;
  }

  if (hasRightZone) {
    const resZoneW = resInnerMaxW + ZONE_PAD_X * 2;
    const resZoneH = curResY + ZONE_PAD_BOTTOM;
    nodes.push({
      key: 'zone:result',
      kind: 'zone',
      x: resZoneX,
      y: 0,
      w: resZoneW,
      h: resZoneH,
      z: 0,
      tone: 'neutral',
      groups: [],
      delay: 80,
      label: 'QUERY RESULT',
    });
  }

  // Compute bounding box
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const n of nodes) {
    if (n.x < minX) minX = n.x;
    if (n.y < minY) minY = n.y;
    if (n.x + n.w > maxX) maxX = n.x + n.w;
    if (n.y + n.h > maxY) maxY = n.y + n.h;
  }
  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = 600;
    maxY = 300;
  }

  return {
    nodes,
    links,
    callouts,
    bounds: { minX, minY, maxX, maxY },
  };
}
