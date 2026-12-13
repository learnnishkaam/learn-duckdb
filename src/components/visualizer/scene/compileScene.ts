import { matchBucketForRow, type GroupBucket, type TraceStep, type VizRow, type VizTable } from '../tracer';
import {
  COL_HEADER_H,
  MAX_RESULT_CELL_CHARS,
  MAX_RESULT_COLS,
  MAX_SCENE_ROWS,
  MAX_SOURCE_CELL_CHARS,
  MAX_SOURCE_COLS,
  ROW_H,
  ROW_INSET,
  ROW_PITCH,
  SLAB_HEADER_H,
  SLOT_GAP,
  SLOT_H,
  TABLE_GAP_X,
  ZONE_GAP_X,
  ZONE_PAD_BOTTOM,
  ZONE_PAD_TOP,
  ZONE_PAD_X,
  formatVal,
  hashKeyBadge,
  mapRowStatus,
  measureSlabMetrics,
  pickColumns,
  shortColName,
} from './measure';
import type { SceneCallout, SceneCell, SceneFrame, SceneLink, SceneNode, Tone } from './types';

interface CompileCtx {
  step: TraceStep;
  sourceTables: VizTable[];
  buckets: GroupBucket[];
  resRowsLimited: VizRow[];
  nodes: SceneNode[];
  links: SceneLink[];
  callouts: SceneCallout[];
  sourceRowGroups: Map<string, Set<string>>;
  presentRowKeys: Set<string>;
  sourceRowLookup: Map<string, VizRow>;
}

function indexRowGroups(step: TraceStep, resRowsLimited: VizRow[]): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  const add = (nodeKey: string, group: string) => {
    let set = map.get(nodeKey);
    if (!set) {
      set = new Set();
      map.set(nodeKey, set);
    }
    set.add(group);
  };

  for (const jl of step.joinLinks || []) {
    const g = `j:${jl.leftTableId}:${jl.leftRid}+${jl.rightTableId}:${jl.rightRid}`;
    add(`row:${jl.leftTableId}:${jl.leftRid}`, g);
    add(`row:${jl.rightTableId}:${jl.rightRid}`, g);
  }

  const sourceTables = step.sourceTables || [];
  const primarySrcId = sourceTables[0]?.id || '';
  for (const b of step.buckets || []) {
    const g = `b:${b.groupKey}`;
    for (const mr of b.memberRids) {
      if (mr.includes('|') && sourceTables.length >= 2) {
        const [l, r] = mr.split('|');
        if (l && l !== 'null') add(`row:${sourceTables[0].id}:${l}`, g);
        if (r && r !== 'null') add(`row:${sourceTables[1].id}:${r}`, g);
      } else if (primarySrcId) {
        add(`row:${primarySrcId}:${mr}`, g);
      }
    }
  }

  for (const rRow of resRowsLimited) {
    const g = `r:${rRow.rid}`;
    for (const [srcId, rids] of Object.entries(rRow.sourceRids)) {
      for (const rid of rids) add(`row:${srcId}:${rid}`, g);
    }
  }

  return map;
}

function buildDatabaseZone(ctx: CompileCtx): { hasDbZone: boolean; dbZoneW: number } {
  const { step, sourceTables, nodes, links, callouts, sourceRowGroups, presentRowKeys, sourceRowLookup } = ctx;
  if (sourceTables.length === 0) return { hasDbZone: false, dbZoneW: 0 };

  const isBranchStack =
    sourceTables.length > 1 && sourceTables.every(t => t.sourceKind === 'branch');
  let curDbX = ZONE_PAD_X;
  let curDbY = ZONE_PAD_TOP;
  let maxBranchW = 0;
  let dbMaxBottom = ZONE_PAD_TOP;

  sourceTables.forEach((tbl, tIdx) => {
    const tone: Tone = tIdx === 0 ? 'a' : tIdx === 1 ? 'b' : 'c';
    const visRows = tbl.rows.slice(0, MAX_SCENE_ROWS);
    const visCols = pickColumns(tbl, MAX_SOURCE_COLS);
    const hiddenColsCount = Math.max(0, tbl.columns.length - visCols.length);
    const { colWidths, sublabelText, slabW, slabH } = measureSlabMetrics(
      tbl.label,
      visCols,
      visRows,
      tbl.totalRowCount,
      hiddenColsCount,
      { isResult: false, maxChars: MAX_SOURCE_CELL_CHARS, minSlabW: 210 }
    );

    const slabX = isBranchStack ? ZONE_PAD_X : curDbX;
    const slabY = isBranchStack ? curDbY : ZONE_PAD_TOP;
    const hlCols = new Set(tbl.highlightedColumns || []);
    const joinKeyCol = tIdx === 0 ? step.joinLeftCol : step.joinRightCol;
    const tblDelay = tIdx * 60;

    nodes.push({
      key: `slab:${tbl.id}`,
      kind: 'slab',
      slabKind: 'table',
      x: slabX,
      y: slabY,
      w: slabW,
      h: slabH,
      z: 2,
      tone,
      groups: [],
      delay: tblDelay,
      enterMode: 'drop',
      label: tbl.label,
      sublabel: sublabelText,
      columns: visCols.map((c, ci) => ({
        name: shortColName(c),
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

      const rowY = slabY + SLAB_HEADER_H + COL_HEADER_H + rIdx * ROW_PITCH + 3;
      const cells: SceneCell[] = visCols.map((col, ci) => {
        const raw = row.values[col];
        const isNull = raw === null || raw === undefined;
        const isJoinKey =
          Boolean(joinKeyCol) && (col === joinKeyCol || col.endsWith(`.${joinKeyCol}`));
        const isHl = hlCols.has(col) || Array.from(hlCols).some(h => col.endsWith(`.${h}`));
        const formatted = formatVal(raw, MAX_SOURCE_CELL_CHARS);
        return {
          col,
          text: formatted.text,
          fullText: formatted.fullText,
          isNull,
          isHighlight: isHl,
          isUpdated: false,
          keyBadge: isJoinKey && !isNull ? hashKeyBadge(raw) : undefined,
          width: colWidths[ci],
        };
      });

      const highlightMatchedSteps = new Set([
        'SELECT',
        'ORDER BY',
        'LIMIT',
        'WINDOW',
        'PIVOT',
        'UNPIVOT',
        'SUMMARIZE',
        'DESCRIBE',
        'PRAGMA',
        'SHOW',
      ]);

      nodes.push({
        key: rowKey,
        kind: 'row',
        x: slabX + ROW_INSET,
        y: rowY,
        w: slabW - ROW_INSET * 2,
        h: ROW_H,
        z: 6,
        tone,
        groups,
        delay: tblDelay + rIdx * 28,
        enterMode: 'rise',
        status:
          mappedStatus === 'idle' && highlightMatchedSteps.has(step.id) && groupsSet.size > 0
            ? 'match'
            : mappedStatus,
        cells,
      });

      if (step.id === 'WHERE' || step.id === 'QUALIFY') {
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
      } else if (
        (step.id === 'UNION' || step.id === 'INTERSECT' || step.id === 'EXCEPT') &&
        row.status === 'fail' &&
        failCallouts < 2
      ) {
        failCallouts++;
        callouts.push({
          key: `co:set-drop:${rowKey}`,
          anchorKey: rowKey,
          side: 'l',
          text:
            step.id === 'UNION'
              ? 'duplicate ✗'
              : step.id === 'EXCEPT'
              ? 'subtracted ✗'
              : 'only one side ✗',
          tone: 'warn',
          delay: 520 + failCallouts * 80,
          groups,
        });
      }
    });

    dbMaxBottom = Math.max(dbMaxBottom, slabY + slabH);
    if (isBranchStack) {
      maxBranchW = Math.max(maxBranchW, slabW);
      curDbY += slabH + (tIdx < sourceTables.length - 1 ? 24 : 0);
    } else {
      curDbX += slabW + (tIdx < sourceTables.length - 1 ? TABLE_GAP_X : 0);
    }
  });

  const dbZoneW = isBranchStack ? ZONE_PAD_X + maxBranchW + ZONE_PAD_X : curDbX + ZONE_PAD_X;
  const dbZoneH = dbMaxBottom + ZONE_PAD_BOTTOM;
  const zoneLabel = sourceTables.some(t => t.sourceKind === 'expression')
    ? 'EXPRESSIONS'
    : sourceTables.some(t => t.sourceKind === 'catalog')
    ? 'DUCKDB CATALOG'
    : isBranchStack || sourceTables.some(t => t.sourceKind === 'branch')
    ? 'SET BRANCHES'
    : sourceTables.some(t => t.sourceKind === 'cte' || t.label.includes('(CTE)'))
    ? 'UPSTREAM INPUTS'
    : 'DATABASE';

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
    label: zoneLabel,
  });

  // Join match cords (Table A ↔ Table B)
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
        groups: [
          g,
          fromKey,
          toKey,
          ...Array.from(sourceRowGroups.get(fromKey) || []),
          ...Array.from(sourceRowGroups.get(toKey) || []),
        ],
      });
    });
  }

  return { hasDbZone: true, dbZoneW };
}

function buildPlanZone(ctx: CompileCtx, hasDbZone: boolean): { hasPlanZone: boolean; planZoneW: number } {
  const { step, nodes, links } = ctx;
  const explainOps = step.explainOps || [];
  const explainOpDetails = step.explainOpDetails || [];
  if (hasDbZone || explainOps.length === 0) return { hasPlanZone: false, planZoneW: 0 };

  const uniqueOps = explainOps.slice(0, 10);
  const opW = 240;
  const opH = 38;
  const opGap = 20;
  const planZoneW = opW + ZONE_PAD_X * 2;
  const planZoneH =
    ZONE_PAD_TOP + uniqueOps.length * opH + Math.max(0, uniqueOps.length - 1) * opGap + ZONE_PAD_BOTTOM;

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
      groups: ['plan', opKey],
      delay: idx * 70,
      enterMode: 'drop',
      opName: op.replace(/_/g, ' '),
      opDetail: explainOpDetails[idx]?.detail,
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

  return { hasPlanZone: true, planZoneW };
}

function buildBucketsAside(
  ctx: CompileCtx,
  resZoneX: number,
  curResY: number
): { nextResY: number; bucketSlabW: number } {
  const { step, sourceTables, buckets, resRowsLimited, nodes, presentRowKeys, sourceRowLookup } = ctx;
  if (buckets.length === 0) return { nextResY: curResY, bucketSlabW: 0 };

  const primarySrcId = sourceTables[0]?.id || '';
  const visBuckets = buckets.slice(0, 8);
  const maxKeyLen = visBuckets.reduce((m, b) => Math.max(m, b.groupKey.length), 8);
  const bucketSlabW = Math.min(500, Math.max(340, maxKeyLen * 8 + 220));
  const bucketSlabH = 42 + visBuckets.length * (SLOT_H + SLOT_GAP) + 12;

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

    const memberKeys: string[] = [];
    for (const mr of bucket.memberRids) {
      const cleanRid = mr.includes('|') ? mr.split('|')[0] : mr;
      const rk = `row:${primarySrcId}:${cleanRid}`;
      if (presentRowKeys.has(rk)) memberKeys.push(rk);
    }

    const slotGroups = [bucketGroup, slotKey, ...memberKeys];
    for (const rRow of resRowsLimited) {
      if (matchBucketForRow([bucket], rRow.values)) {
        slotGroups.push(`r:${rRow.rid}`);
      }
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

    const maxTokens = Math.min(memberKeys.length, 4);
    for (let ti = 0; ti < maxTokens; ti++) {
      const srcKey = memberKeys[ti];
      const srcRow = sourceRowLookup.get(srcKey);
      const tokW = 46;
      const tokX = slotX + slotW - (maxTokens - ti) * (tokW + 5) - 6;
      const tokY = slotY + 7;
      const valPreview = srcRow
        ? formatVal(Object.values(srcRow.values)[1] ?? Object.values(srcRow.values)[0], 8).text.slice(0, 6)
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

  return { nextResY: curResY + bucketSlabH + 22, bucketSlabW };
}

function buildResultSlab(
  ctx: CompileCtx,
  resZoneX: number,
  curResY: number,
  minSlabW: number,
  hasDbZone: boolean,
  hasPlanZone: boolean
): { nextResY: number; slabW: number } {
  const { step, sourceTables, buckets, resRowsLimited, nodes, links, callouts, presentRowKeys } = ctx;
  const resultTable = step.resultTable;
  if (!resultTable) return { nextResY: curResY, slabW: minSlabW };

  const isGluedJoin =
    step.id === 'JOIN' &&
    step.joinSplitIndex !== undefined &&
    step.joinSplitIndex > 0 &&
    step.joinSplitIndex < resultTable.columns.length;

  const gluedLeftCount = isGluedJoin ? Math.min(2, step.joinSplitIndex!) : 0;
  const visCols = isGluedJoin
    ? [
        ...resultTable.columns.slice(0, gluedLeftCount),
        ...resultTable.columns.slice(
          step.joinSplitIndex!,
          step.joinSplitIndex! + Math.min(2, resultTable.columns.length - step.joinSplitIndex!)
        ),
      ]
    : pickColumns(resultTable, MAX_RESULT_COLS);

  const hiddenColsCount = isGluedJoin ? 0 : Math.max(0, resultTable.columns.length - visCols.length);
  const { colWidths, sublabelText, slabW, slabH } = measureSlabMetrics(
    resultTable.label,
    visCols,
    resRowsLimited,
    resultTable.totalRowCount,
    hiddenColsCount,
    {
      isResult: true,
      maxChars: MAX_RESULT_CELL_CHARS,
      minSlabW,
      extraInnerPad: isGluedJoin ? 4 : 0,
    }
  );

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
    sublabel: sublabelText,
    emptyMessage: resRowsLimited.length === 0 ? 'No rows matched' : undefined,
    columns: visCols.map((c, ci) => ({
      name: shortColName(c),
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

    const srcEntries = Object.entries(rRow.sourceRids).filter(([, rids]) => rids.length > 0);
    const srcKeys: string[] = [];
    for (const [sId, rids] of srcEntries) {
      for (const r of rids) {
        const k = `row:${sId}:${r}`;
        if (presentRowKeys.has(k)) srcKeys.push(k);
      }
    }

    const matchedBucket = matchBucketForRow(buckets, rRow.values);
    const bucketSlotKey = matchedBucket ? `slot:${matchedBucket.groupKey}` : undefined;

    const allGroups = [
      rowGroup,
      ...srcKeys,
      ...(matchedBucket ? [`b:${matchedBucket.groupKey}`, bucketSlotKey!] : []),
    ];
    if (srcEntries.length >= 2) {
      const [lId, lRids] = srcEntries[0];
      const [rId, rRids] = srcEntries[1];
      if (lRids[0] && rRids[0]) allGroups.push(`j:${lId}:${lRids[0]}+${rId}:${rRids[0]}`);
    }

    const mappedStatus = mapRowStatus(rRow.status, step.id);

    if (isGluedJoin) {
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

      const makeSegCells = (cols: string[], offset: number): SceneCell[] =>
        cols.map((col, ci) => {
          const raw = rRow.values[col];
          const formatted = formatVal(raw, MAX_RESULT_CELL_CHARS);
          return {
            col,
            text: formatted.text,
            fullText: formatted.fullText,
            isNull: raw === null || raw === undefined,
            isHighlight: false,
            isUpdated: false,
            width: colWidths[offset + ci],
          };
        });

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
        cells: makeSegCells(leftCols, 0),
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
        cells: makeSegCells(rightCols, gluedLeftCount),
      });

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
          hoverOnly: false,
          groups: allGroups,
        });
      }
    } else {
      const resKey = `res:${rRow.rid}`;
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
        delay: 240 + rIdx * 42 + (bucketSlotKey ? 280 : 0),
        enterFrom: bucketSlotKey ?? srcKeys[0],
        status: mappedStatus === 'idle' ? 'match' : mappedStatus,
        cells: visCols.map((col, ci) => {
          const raw = rRow.values[col];
          const isUpdated = rRow.status === 'updated' && Boolean(rRow.updatedCols?.includes(col));
          const formatted = formatVal(raw, MAX_RESULT_CELL_CHARS);
          const oldFormatted =
            isUpdated && rRow.oldValues
              ? formatVal(rRow.oldValues[col], MAX_RESULT_CELL_CHARS)
              : undefined;
          return {
            col,
            text: formatted.text,
            fullText: oldFormatted ? `${oldFormatted.fullText} → ${formatted.fullText}` : formatted.fullText,
            oldText: oldFormatted?.text,
            isNull: raw === null || raw === undefined,
            isHighlight: false,
            isUpdated,
            width: colWidths[ci],
          };
        }),
      });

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
        const isBranchStack =
          sourceTables.length > 1 && sourceTables.every(t => t.sourceKind === 'branch');
        const rightmostTableId = sourceTables[sourceTables.length - 1]?.id;
        for (const sk of srcKeys) {
          const isFromRightmost =
            isBranchStack || sourceTables.length === 1 || sk.startsWith(`row:${rightmostTableId}:`);
          links.push({
            key: `trace:${sk}->${resKey}`,
            kind: 'trace',
            fromKey: sk,
            fromSide: 'r',
            toKey: resKey,
            toSide: 'l',
            bend: 52,
            arrow: true,
            draw: isFromRightmost,
            delay: 280 + rIdx * 35,
            hoverOnly: !isFromRightmost,
            groups: allGroups,
          });
        }
      }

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

  const explainOps = step.explainOps || [];
  if (hasPlanZone && explainOps.length > 0) {
    const lastOpIdx = Math.min(explainOps.length, 10) - 1;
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

  const hasRowTraceLinks = links.some(l => l.kind === 'trace');
  if (hasDbZone && !hasRowTraceLinks && buckets.length === 0) {
    sourceTables.forEach((src, sIdx) => {
      const isRightmost = sIdx === sourceTables.length - 1;
      links.push({
        key: `slab-feed:${src.id}->${resultTable.id}`,
        kind: 'trace',
        fromKey: `slab:${src.id}`,
        fromSide: isRightmost ? 'r' : 't',
        toKey: `slab:${resultTable.id}`,
        toSide: isRightmost ? 'l' : 't',
        bend: isRightmost ? 48 : 56,
        arrow: true,
        draw: true,
        delay: 320 + sIdx * 80,
        hoverOnly: false,
        groups: [`slab:${src.id}`, `slab:${resultTable.id}`],
      });
    });
  }

  return { nextResY: curResY + slabH, slabW };
}

export function compileStepToScene(step: TraceStep): SceneFrame {
  const sourceTables = step.sourceTables || [];
  const buckets = step.buckets || [];
  const resRowsLimited = step.resultTable ? step.resultTable.rows.slice(0, MAX_SCENE_ROWS) : [];

  const ctx: CompileCtx = {
    step,
    sourceTables,
    buckets,
    resRowsLimited,
    nodes: [],
    links: [],
    callouts: [],
    sourceRowGroups: indexRowGroups(step, resRowsLimited),
    presentRowKeys: new Set<string>(),
    sourceRowLookup: new Map<string, VizRow>(),
  };

  const { hasDbZone, dbZoneW } = buildDatabaseZone(ctx);
  const { hasPlanZone, planZoneW } = buildPlanZone(ctx, hasDbZone);

  const hasRightZone = buckets.length > 0 || Boolean(step.resultTable);
  const resZoneX = hasDbZone ? dbZoneW + ZONE_GAP_X : hasPlanZone ? planZoneW + ZONE_GAP_X : 0;

  if (hasRightZone) {
    const { nextResY: afterBucketsY, bucketSlabW } = buildBucketsAside(ctx, resZoneX, ZONE_PAD_TOP);
    const { nextResY: finalResY, slabW } = buildResultSlab(
      ctx,
      resZoneX,
      afterBucketsY,
      Math.max(280, bucketSlabW),
      hasDbZone,
      hasPlanZone
    );
    const resInnerMaxW = Math.max(280, bucketSlabW, slabW);
    const rightZoneLabel =
      step.resultKind === 'cte' || step.badge === 'CTE' || step.badge === 'RECURSIVE'
        ? 'CTE MATERIALIZATION'
        : step.resultKind === 'view' || step.badge === 'VIEW'
        ? 'VIEW DEFINITION'
        : 'QUERY RESULT';

    ctx.nodes.push({
      key: 'zone:result',
      kind: 'zone',
      x: resZoneX,
      y: 0,
      w: resInnerMaxW + ZONE_PAD_X * 2,
      h: finalResY + ZONE_PAD_BOTTOM,
      z: 0,
      tone: 'neutral',
      groups: [],
      delay: 80,
      label: rightZoneLabel,
    });
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const n of ctx.nodes) {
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
  } else {
    if (ctx.callouts.some(c => c.side === 'l')) minX -= 140;
    if (ctx.callouts.some(c => c.side === 'r')) maxX += 110;
  }

  return {
    nodes: ctx.nodes,
    links: ctx.links,
    callouts: ctx.callouts,
    bounds: { minX, minY, maxX, maxY },
  };
}
