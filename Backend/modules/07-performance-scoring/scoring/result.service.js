import { prisma } from '../../../config/database.js';
import { toNumber } from '../../05-contract-cascading/measurement.js';
import { APPROVED_STATUSES, PERSON_REF } from '../../05-contract-cascading/contract.shared.js';
import { addDays } from '../../06-reporting-periods/period.rules.js';
import { aggregateOffices, combineDirectAndAggregated, combineStaff, rollUpPeriods } from '../rules/aggregation.rules.js';

/**
 * Module 07 — Where a KPI's result comes from for one period:
 *  - the office's own figure (DIRECT), plus what its subordinate offices achieved (AGGREGATED), giving the TOTAL.
 *    When people of the office hold the KPI on their staff contracts, its own figure is theirs added up, not typed;
 *  - or, in a longer period such as the year end, the approved totals of the shorter periods inside it.
 * Only approved results of other reports count. Nothing here writes to the database.
 */

const REPORT_READY = { status: 'APPROVED' };

export const LINE_INCLUDE = {
  kpi: { include: { scale: { include: { levels: { orderBy: { sortOrder: 'asc' } } } }, unit: true, currency: true } },
  contract: { select: { id: true, officeId: true, office: { select: { id: true, name: true, code: true } } } },
  baselines: { include: { effectiveFromPeriod: { select: { startDate: true } } }, orderBy: { versionNo: 'desc' } },
  targets: { include: { effectiveFromPeriod: { select: { startDate: true } } }, orderBy: { versionNo: 'desc' } },
  weights: { orderBy: { versionNo: 'desc' } },
  allocationsGiven: { where: { allocationType: 'RETAINED' }, select: { allocatedAmount: true } },
  // Every office the KPI was passed to, signed or not yet: it is passed down from the moment it is assigned
  _count: { select: { children: { where: { status: { not: 'CANCELLED' } } } } },
  children: {
    where: { status: { in: APPROVED_STATUSES } },
    select: {
      id: true,
      reportingFrequencyId: true,
      contract: { select: { office: { select: { id: true, name: true, code: true } } } },
      weights: { where: { isCurrent: true }, take: 1, select: { weight: true } },
    },
  },
  // The parts of this KPI the office gave its own people on their staff contracts
  staffParts: {
    where: { status: { in: APPROVED_STATUSES } },
    select: {
      id: true,
      reportingFrequencyId: true,
      contract: { select: { office: { select: { id: true, name: true, code: true } }, person: PERSON_REF } },
      weights: { where: { isCurrent: true }, take: 1, select: { weight: true } },
    },
  },
};

/**
 * The assignments a report covers: those reported in this period, plus everything else at the year end.
 */
export const dueAssignments = (contractId, period) =>
  prisma.kpiAssignment.findMany({
    where: {
      contractId,
      status: { in: APPROVED_STATUSES },
      ...(period.isYearEnd ? {} : { reportingFrequencyId: period.frequencyId }),
    },
    include: LINE_INCLUDE,
    orderBy: { kpi: { name: 'asc' } },
  });

/**
 * Whether the KPI was passed to any office below. Such an office does not type the KPI's figure unless it kept part;
 * it does not wait for the offices below to sign first.
 */
export const hasOfficesBelow = (assignment) => (assignment._count?.children ?? assignment.children.length) > 0;

export const isDirectEntry = (assignment, period) => assignment.reportingFrequencyId === period.frequencyId;

/**
 * The version in force for a period: the newest one that applies from this period or earlier.
 */
export const versionFor = (versions, period) =>
  versions.find((version) => !version.effectiveFromPeriod || version.effectiveFromPeriod.startDate <= period.startDate) ?? versions[versions.length - 1];

/**
 * A stored value as a result, using the converted amount for money so currencies are never mixed.
 */
export const toResult = (row) => {
  if (!row || row.reportingStatus === 'NOT_REPORTED') return null;
  return {
    value: toNumber(row.convertedValue) ?? toNumber(row.value),
    numerator: toNumber(row.numerator),
    denominator: toNumber(row.denominator),
    scaleLevelId: row.scaleLevelId,
  };
};

/**
 * Approved totals of one assignment for its own periods inside a date window, earliest first.
 */
const approvedTotalsInWindow = async (assignmentId, frequencyId, startDate, endDate) => {
  const rows = await prisma.performanceValue.findMany({
    where: {
      assignmentId,
      contributionType: 'TOTAL',
      report: { ...REPORT_READY, reportingPeriod: { frequencyId, startDate: { gte: startDate }, endDate: { lte: endDate } } },
    },
    include: { report: { select: { reportingPeriod: { select: { endDate: true } } } } },
  });
  return rows.sort((a, b) => a.report.reportingPeriod.endDate - b.report.reportingPeriod.endDate);
};

const periodCountInWindow = (fiscalYearId, frequencyId, startDate, endDate) =>
  prisma.reportingPeriod.count({ where: { fiscalYearId, frequencyId, startDate: { gte: startDate }, endDate: { lte: endDate } } });

/**
 * What one subordinate office achieved within the window, ready for aggregation.
 */
const childResult = async (child, kpi, period) => {
  const rows = await approvedTotalsInWindow(child.id, child.reportingFrequencyId, period.startDate, period.endDate);
  const expected = await periodCountInWindow(period.fiscalYearId, child.reportingFrequencyId, period.startDate, period.endDate);
  const latest = await prisma.kpiAchievement.findFirst({
    where: { assignmentId: child.id, reportingPeriod: { startDate: { gte: period.startDate }, endDate: { lte: period.endDate } } },
    orderBy: { reportingPeriod: { endDate: 'desc' } },
    select: { targetMet: true, targetAchievementCapped: true },
  });
  return {
    assignmentId: child.id,
    office: child.contract.office,
    ...(child.contract.person && { person: child.contract.person }),
    result: rollUpPeriods(kpi, rows.map(toResult)),
    isComplete: expected > 0 && rows.length >= expected,
    targetMet: latest?.targetMet ?? null,
    targetAchievement: toNumber(latest?.targetAchievementCapped),
    weight: toNumber(child.weights[0]?.weight) ?? 0,
  };
};

/**
 * Result of a KPI measured by shorter periods, for a longer period.
 */
// Methods that turn the offices below into a score, such as the share of them meeting their target
const SCORE_METHODS = ['SHARE_MEETING_TARGET', 'WEIGHTED_SCORE'];
const isScoredFromBelow = (assignment) => assignment.children.length > 0 && SCORE_METHODS.includes(assignment.kpi.aggregationMethod);

const resolveFromShorterPeriods = async (assignment, period) => {
  const rows = await approvedTotalsInWindow(assignment.id, assignment.reportingFrequencyId, period.startDate, period.endDate);
  const expected = await periodCountInWindow(period.fiscalYearId, assignment.reportingFrequencyId, period.startDate, period.endDate);
  // Each period of a KPI scored from below holds a score, not a measured value, so the longer period takes the
  // latest score as it is instead of adding scores up as if they were results
  const scored = isScoredFromBelow(assignment);
  const results = rows.map(toResult).filter(Boolean);
  return {
    direct: null,
    aggregated: { kind: 'NONE' },
    children: [],
    staff: [],
    fromStaff: false,
    total: scored ? null : rollUpPeriods(assignment.kpi, rows.map(toResult)),
    scorePercent: scored ? results.at(-1)?.value ?? null : null,
    needsOwnFigure: false,
    retained: 0,
    isComplete: expected > 0 && rows.length >= expected,
  };
};

/**
 * Result of a KPI reported in this very period: own figure plus subordinate offices.
 * directRow is the office's DIRECT value on this report, if any. Where the office's people hold the KPI, its own
 * figure is their approved results added up instead, whatever is stored.
 */
const resolveFromOfficeWork = async (assignment, period, directRow) => {
  const staff = await Promise.all((assignment.staffParts ?? []).map((part) => childResult(part, assignment.kpi, period)));
  const fromStaff = staff.length > 0;
  const direct = fromStaff ? combineStaff(assignment.kpi, staff) : toResult(directRow);
  const children = await Promise.all(assignment.children.map((child) => childResult(child, assignment.kpi, period)));
  const aggregated = aggregateOffices(assignment.kpi, children);
  const total = combineDirectAndAggregated(assignment.kpi, assignment.scopeRelation, direct, aggregated);
  const scorePercent = aggregated.kind === 'SCORE' ? aggregated.scorePercent : null;

  const retainsWork = assignment.allocationsGiven.some((row) => toNumber(row.allocatedAmount) > 0);
  // Bottom offices and offices that kept part of the target do their own work. They type its figure, unless their
  // people hold the KPI, whose results make it up.
  const doesOwnWork = !hasOfficesBelow(assignment) || retainsWork;
  const needsOwnFigure = doesOwnWork && !fromStaff;
  return {
    direct,
    aggregated,
    children,
    staff,
    fromStaff,
    total: scorePercent === null ? total : null,
    scorePercent,
    needsOwnFigure,
    retained: assignment.allocationsGiven.reduce((sum, row) => sum + (toNumber(row.allocatedAmount) ?? 0), 0),
    // Offices that have not signed yet have nothing to report, so the KPI is not complete until they have
    isComplete: (assignment._count?.children ?? children.length) === children.length && children.every((child) => child.isComplete) && staff.every((part) => part.isComplete) && (!needsOwnFigure || Boolean(direct) || scorePercent !== null),
  };
};

export const resolveResult = (assignment, period, directRow) =>
  isDirectEntry(assignment, period) ? resolveFromOfficeWork(assignment, period, directRow) : resolveFromShorterPeriods(assignment, period);

/**
 * The figure judged against the annual target: earlier approved periods of the year plus this period's fresh total.
 * This period's stored row is never reread, because it may be about to be replaced by the total just calculated.
 */
export const resultSoFar = async (assignment, period, fiscalYearStart, currentTotal) => {
  if (!isDirectEntry(assignment, period)) return currentTotal;
  const earlier = await approvedTotalsInWindow(assignment.id, assignment.reportingFrequencyId, fiscalYearStart, addDays(period.startDate, -1));
  return rollUpPeriods(assignment.kpi, [...earlier.map(toResult), currentTotal]);
};

export default { LINE_INCLUDE, dueAssignments, hasOfficesBelow, isDirectEntry, versionFor, toResult, resolveResult, resultSoFar };
