import { prisma } from '../../../config/database.js';
import { PERMISSIONS } from '../../../config/permissions.js';
import { startOfTodayUtc } from '../../../utils/dates.js';
import { notFound } from '../../../utils/httpError.js';
import { parseUuid } from '../../../utils/validation.js';
import { APPROVED_STATUSES, PERSON_REF, isOwnStaffContract, worksOnContract } from '../../05-contract-cascading/contract.shared.js';
import { toNumber } from '../../05-contract-cascading/measurement.js';
import { EVIDENCE_LINE_SELECT, formatEvidenceLine } from '../../08-evidence-documents/evidence.shape.js';
import { ownOfficeIdsOf, reviewsContract } from '../reports/report.access.js';
import { deadlineState } from '../reports/report.service.js';
import { EDITABLE_STATUSES } from '../reports/reportValue.service.js';
import { rollUpPeriods } from '../rules/aggregation.rules.js';
import { calculateAchievement } from '../rules/achievement.rules.js';
import { loadScoringSettings, previewLines } from '../scoring/scoring.service.js';
import { LINE_INCLUDE, hasOfficesBelow, resolveResult, toResult } from '../scoring/result.service.js';

/**
 * Module 07 — The two year views of an office's performance:
 *  - the performance sheet, where results are entered each period: one section per reporting frequency, one column
 *    per period, the open period editable;
 *  - the year report, read only: approved results added up for the year, one column per office below plus the
 *    office's own work.
 * Both are read from the reports themselves; nothing is stored here.
 * Either one opens an office's contract, or with contractId a staff contract, for its person and their reviewer.
 */

const SIGNED = ['SIGNED', 'APPROVED'];
const OFFICE_REF = { select: { id: true, name: true, code: true } };
const SHEET_INCLUDE = { ...LINE_INCLUDE, reportingFrequency: true, kpi: { include: { ...LINE_INCLUDE.kpi.include, theme: { include: { parent: true } } } } };
const REPORT_INCLUDE = {
  contract: { select: { id: true, officeId: true, assigningOfficeId: true, fiscalYearId: true } },
  reportingPeriod: { include: { fiscalYear: true } },
};

const themeOf = (kpi) => {
  const theme = kpi.theme;
  if (!theme) return { theme: null, subTheme: null };
  const ref = (row) => ({ id: row.id, name: row.name, sortOrder: row.sortOrder });
  return theme.parent ? { theme: ref(theme.parent), subTheme: ref(theme) } : { theme: ref(theme), subTheme: null };
};

const kpiOf = (kpi) => ({
  id: kpi.id,
  name: kpi.name,
  measurementType: kpi.measurementType,
  direction: kpi.direction,
  unit: kpi.unit,
  currency: kpi.currency,
  remark: kpi.remark,
  requiresEvidence: kpi.requiresEvidence,
  evidenceRequirement: kpi.evidenceRequirement,
  levels: kpi.scale?.levels.map(({ id, name }) => ({ id, name })) ?? [],
});

const rowOf = (assignment) => ({
  assignmentId: assignment.id,
  kpi: kpiOf(assignment.kpi),
  ...themeOf(assignment.kpi),
  weight: toNumber(assignment.weights[0]?.weight),
  baseline: assignment.baselines[0] ?? null,
  target: assignment.targets[0] ?? null,
  frequencyId: assignment.reportingFrequencyId,
  frequencyName: assignment.reportingFrequency?.name ?? null,
  hasOfficesBelow: hasOfficesBelow(assignment),
  heldByStaff: assignment.staffParts.length > 0,
  kept: assignment.allocationsGiven.reduce((sum, row) => sum + (toNumber(row.allocatedAmount) ?? 0), 0),
});

/**
 * Whether the person may look at an office's performance: with a report permission that reaches it. Working in the
 * office is not enough, because staff see only their own staff contract.
 */
const readsOffice = async (actor, officeId) =>
  (await actor.access.can(PERMISSIONS.REPORT_READ, officeId)) || (await actor.access.can(PERMISSIONS.REPORT_REVIEW, officeId)) || actor.access.can(PERMISSIONS.REPORT_CREATE, officeId);

const assertCanRead = async (actor, officeId) => {
  if (!(await readsOffice(actor, officeId))) throw notFound('Office not found');
};

const CONTRACT_INCLUDE = { office: OFFICE_REF, assigningOffice: OFFICE_REF, person: PERSON_REF, fiscalYear: true };

const assignmentsOf = async (contract) => {
  if (!contract) return { contract: null, assignments: [] };
  const assignments = await prisma.kpiAssignment.findMany({
    where: { contractId: contract.id, status: { in: APPROVED_STATUSES } },
    include: SHEET_INCLUDE,
    orderBy: { kpi: { name: 'asc' } },
  });
  return { contract, assignments };
};

/**
 * The signed contract a sheet shows: a staff contract by its id, for its person and whoever reviews it, or an office's
 * own contract for the year.
 */
const openContract = async ({ fiscalYearId, officeId, contractId }, actor) => {
  if (contractId) {
    const contract = await prisma.performanceContract.findUnique({ where: { id: parseUuid(contractId, 'contractId') }, include: CONTRACT_INCLUDE });
    const allowed = contract?.personId && SIGNED.includes(contract.status) && (isOwnStaffContract(actor, contract) || actor.access.canGlobally(PERMISSIONS.REPORT_READ) || (await reviewsContract(actor, PERMISSIONS.REPORT_REVIEW, contract)));
    if (!allowed) throw notFound('Contract not found');
    return assignmentsOf(contract);
  }
  const office = parseUuid(officeId, 'officeId');
  await assertCanRead(actor, office);
  return assignmentsOf(await prisma.performanceContract.findFirst({ where: { fiscalYearId: parseUuid(fiscalYearId, 'fiscalYearId'), officeId: office, personId: null, status: { in: SIGNED } }, include: CONTRACT_INCLUDE }));
};

const contractRef = (contract) => ({
  id: contract.id,
  office: contract.office,
  assigningOffice: contract.assigningOffice,
  person: contract.person,
  fiscalYear: { id: contract.fiscalYear.id, name: contract.fiscalYear.name, status: contract.fiscalYear.status },
});

// ===== Offices the person can open =====

/**
 * Offices with a signed contract in the year that the person may look at, their own first.
 */
export const listPerformanceOffices = async ({ fiscalYearId } = {}, actor) => {
  const contracts = await prisma.performanceContract.findMany({
    where: { fiscalYearId: parseUuid(fiscalYearId, 'fiscalYearId'), personId: null, status: { in: SIGNED } },
    // parentOfficeId tells the top office apart, whose people may see the whole university
    select: { officeId: true, office: { select: { ...OFFICE_REF.select, parentOfficeId: true } }, assigningOfficeId: true },
    orderBy: { office: { name: 'asc' } },
  });
  const own = await ownOfficeIdsOf(actor);
  const visible = [];
  for (const contract of contracts) {
    if (await readsOffice(actor, contract.officeId)) visible.push({ ...contract.office, isOwn: own.has(contract.officeId) });
  }
  return visible.sort((a, b) => Number(b.isOwn) - Number(a.isOwn));
};

// ===== The performance sheet =====

// The office's own figure: typed, or for a KPI its people hold, their approved results added up
const directOf = (resolved, directRow) => {
  if (resolved.fromStaff) return { reportingStatus: resolved.direct ? 'REPORTED' : 'NOT_REPORTED', value: null, numerator: null, denominator: null, scaleLevelId: null, ...resolved.direct, note: null };
  return directRow ? { reportingStatus: directRow.reportingStatus, value: directRow.value, numerator: directRow.numerator, denominator: directRow.denominator, scaleLevelId: directRow.scaleLevelId, note: directRow.note } : null;
};

const cellOf = (resolved, directRow, evidence) => ({
  valueId: directRow?.id ?? null,
  direct: directOf(resolved, directRow),
  fromStaff: Boolean(resolved.fromStaff),
  staff: (resolved.staff ?? []).map(({ person, result }) => ({ person, result })),
  fromBelow: resolved.aggregated?.kind === 'VALUE' ? resolved.aggregated.result : null,
  offices: (resolved.children ?? []).map(({ office, result }) => ({ office, result })),
  total: resolved.total,
  needsOwnFigure: resolved.needsOwnFigure,
  evidence: evidence.filter((item) => directRow && item.performanceValueId === directRow.id),
});

const periodActions = async (actor, contract, period, report) => {
  const today = startOfTodayUtc();
  const hasStarted = period.startDate <= today;
  const editable = contract.fiscalYear.status === 'ACTIVE' && !period.isClosed && hasStarted && (!report || EDITABLE_STATUSES.includes(report.status));
  const deadline = await deadlineState(period, report, today);
  return {
    hasStarted,
    deadline,
    edit: editable && !deadline.isLocked && (await worksOnContract(actor, PERMISSIONS.REPORT_CREATE, contract)),
    submit: editable && !deadline.isLocked && (await worksOnContract(actor, PERMISSIONS.REPORT_SUBMIT, contract)),
    allowLate: editable && deadline.isLate && actor.access.isSuperAdmin,
    attachEvidence: editable && !deadline.isLocked && (await worksOnContract(actor, PERMISSIONS.EVIDENCE_LINK, contract)),
  };
};

/**
 * One office's performance for a year, laid out for entering it: a section per reporting frequency, a column per
 * period. The open period is the earliest one that has started and can still be edited.
 */
export const getPerformanceSheet = async ({ fiscalYearId, officeId, contractId } = {}, actor) => {
  const { contract, assignments } = await openContract({ fiscalYearId, officeId, contractId }, actor);
  if (!contract) return { contract: null, sections: [] };
  const yearId = contract.fiscalYearId;

  const frequencyIds = [...new Set(assignments.map((assignment) => assignment.reportingFrequencyId))];
  const [periods, reports] = await Promise.all([
    prisma.reportingPeriod.findMany({ where: { fiscalYearId: yearId, frequencyId: { in: frequencyIds } }, include: { frequency: true, fiscalYear: true }, orderBy: [{ startDate: 'asc' }, { name: 'asc' }] }),
    prisma.performanceReport.findMany({ where: { contractId: contract.id }, include: REPORT_INCLUDE }),
  ]);

  const sections = [];
  for (const frequencyId of frequencyIds) {
    const own = assignments.filter((assignment) => assignment.reportingFrequencyId === frequencyId);
    const sectionPeriods = periods.filter((period) => period.frequencyId === frequencyId);
    const columns = [];
    const cells = new Map(own.map((assignment) => [assignment.id, {}]));

    for (const period of sectionPeriods) {
      const report = reports.find((candidate) => candidate.reportingPeriodId === period.id) ?? null;
      if (report) {
        const lines = await previewLines(report);
        const valueIds = lines.map((line) => line.directRow?.id).filter(Boolean);
        const evidence = (await prisma.performanceEvidence.findMany({
          where: { performanceValueId: { in: valueIds } },
          select: EVIDENCE_LINE_SELECT,
          orderBy: { createdAt: 'asc' },
        })).map(formatEvidenceLine);
        for (const line of lines) {
          const row = cells.get(line.assignment.id);
          if (row) row[period.id] = cellOf(line.resolved, line.directRow, evidence);
        }
      } else {
        for (const assignment of own) cells.get(assignment.id)[period.id] = cellOf(await resolveResult(assignment, period, null), null, []);
      }
      columns.push({
        id: period.id,
        name: period.name,
        startDate: period.startDate,
        endDate: period.endDate,
        submissionDeadline: period.submissionDeadline,
        isClosed: period.isClosed,
        report: report ? { id: report.id, status: report.status, isLate: report.isLate, lateAllowedUntil: report.lateAllowedUntil, lateAllowedReason: report.lateAllowedReason } : null,
        can: await periodActions(actor, contract, period, report),
      });
    }

    // Periods are entered in order: the open one is the earliest that can still be edited
    const open = columns.find((column) => column.can.edit || column.can.submit || column.can.allowLate);
    sections.push({
      frequency: { id: frequencyId, name: own[0].reportingFrequency.name, intervalMonths: own[0].reportingFrequency.intervalMonths },
      openPeriodId: open?.id ?? null,
      periods: columns,
      rows: own.map((assignment) => ({ ...rowOf(assignment), cells: cells.get(assignment.id) })),
    });
  }
  // The order the university reads them in: quarterly, monthly, semi-annual, annual
  const ORDER = { 3: 0, 1: 1, 6: 2, 12: 3 };
  sections.sort((a, b) => (ORDER[a.frequency.intervalMonths] ?? 9) - (ORDER[b.frequency.intervalMonths] ?? 9));
  return { contract: contractRef(contract), sections };
};

// ===== The year report =====

/**
 * Approved rows of one assignment over the year, of one contribution type, earliest first.
 */
const approvedRows = (assignmentId, contributionType, year) =>
  prisma.performanceValue.findMany({
    where: { assignmentId, contributionType, report: { status: 'APPROVED', reportingPeriod: { fiscalYearId: year.id } } },
    include: { report: { select: { reportingPeriod: { select: { endDate: true, frequencyId: true } } } } },
  });

/**
 * Approved results added up over the year, each KPI the way it rolls up. Only the assignment's own frequency counts,
 * so a quarter is never added to the months inside it.
 */
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The year-to-date result, and how much of the year it covers. A count that adds up (a Sum) is only part way to its
 * annual target part way through the year, so the share of the year it covers says how far it should be by now.
 * Levels and rates are judged as they stand, so they count as fully paced.
 */
const yearFigures = async (assignmentId, frequencyId, kpi, contributionType, year) => {
  const rows = (await approvedRows(assignmentId, contributionType, year))
    .filter((row) => row.report.reportingPeriod.frequencyId === frequencyId)
    .sort((a, b) => a.report.reportingPeriod.endDate - b.report.reportingPeriod.endDate);
  const result = rollUpPeriods(kpi, rows.map(toResult));
  const through = rows.at(-1)?.report.reportingPeriod.endDate;
  const yearDays = (year.endDate - year.startDate) / DAY_MS + 1;
  const pace = kpi.periodRollupMethod === 'SUM' && through ? Math.min(1, ((through - year.startDate) / DAY_MS + 1) / yearDays) : 1;
  return { result, pace: Math.round(pace * 10000) / 10000 };
};


/**
 * How far a year-to-date result reaches, out of 100, judged the way the KPI is scored. Null when it cannot be worked
 * out, such as a stage without approved scoring.
 */
const percentOf = (kpi, baseline, target, result, settings) => {
  if (!result || !target) return null;
  const achievement = calculateAchievement({ kpi, baseline: baseline ?? null, target, weight: 0, actual: result, isInterimSum: kpi.periodRollupMethod === 'SUM', settings });
  const first = kpi.scoringMethod === 'IMPROVEMENT' ? achievement.improvementAchievementCapped : achievement.targetAchievementCapped;
  const second = kpi.scoringMethod === 'IMPROVEMENT' ? achievement.targetAchievementCapped : achievement.improvementAchievementCapped;
  return toNumber(first ?? second);
};

/**
 * An office's results for the year so far, approved only: one column per office below that holds a KPI, one for
 * the office's own work where it does some, and the total.
 */
export const getYearReport = async ({ fiscalYearId, officeId, contractId } = {}, actor) => {
  const { contract, assignments } = await openContract({ fiscalYearId, officeId, contractId }, actor);
  if (!contract) return { contract: null, columns: [], rows: [] };
  const year = contract.fiscalYear;

  const below = new Map();
  for (const assignment of assignments) for (const child of assignment.children) below.set(child.contract.office.id, child.contract.office);
  const ownKey = 'OWN';

  const settings = await loadScoringSettings();
  // Each office below is judged on its own baseline and target
  const childIds = assignments.flatMap((assignment) => assignment.children.map((child) => child.id));
  const childLines = await prisma.kpiAssignment.findMany({
    where: { id: { in: childIds } },
    select: { id: true, baselines: { orderBy: { versionNo: 'desc' }, take: 1 }, targets: { orderBy: { versionNo: 'desc' }, take: 1 } },
  });
  const childLine = new Map(childLines.map((line) => [line.id, line]));

  const rows = [];
  let hasOwnWork = false;
  for (const assignment of assignments) {
    const { kpi } = assignment;
    const cells = {};
    const percents = {};
    const paces = {};
    for (const child of assignment.children) {
      const key = child.contract.office.id;
      const figures = await yearFigures(child.id, child.reportingFrequencyId, kpi, 'TOTAL', year);
      cells[key] = figures.result;
      paces[key] = figures.pace;
      percents[key] = percentOf(kpi, childLine.get(child.id)?.baselines[0], childLine.get(child.id)?.targets[0], cells[key], settings);
    }

    const kept = assignment.allocationsGiven.some((row) => toNumber(row.allocatedAmount) > 0);
    const doesOwnWork = !hasOfficesBelow(assignment) || kept;
    if (doesOwnWork) {
      hasOwnWork = true;
      const own = await yearFigures(assignment.id, assignment.reportingFrequencyId, kpi, 'DIRECT', year);
      cells[ownKey] = own.result;
      paces[ownKey] = own.pace;
      // An office that passed part of the target down is judged on the part it kept: an amount, or for a KPI kept whole the same target
      const keptTarget = !hasOfficesBelow(assignment) ? assignment.targets[0] : kept ? (kpi.isAdditive ? { value: assignment.allocationsGiven.reduce((sum, row) => sum + (toNumber(row.allocatedAmount) ?? 0), 0) } : assignment.targets[0]) : null;
      percents[ownKey] = percentOf(kpi, !hasOfficesBelow(assignment) ? assignment.baselines[0] : null, keptTarget, cells[ownKey], settings);
    }
    const notes = (await approvedRows(assignment.id, 'DIRECT', year)).filter((row) => row.note).sort((a, b) => b.report.reportingPeriod.endDate - a.report.reportingPeriod.endDate);
    const totalFigures = await yearFigures(assignment.id, assignment.reportingFrequencyId, kpi, 'TOTAL', year);
    const total = totalFigures.result;
    rows.push({
      ...rowOf(assignment),
      cells,
      percents,
      paces,
      totalPace: totalFigures.pace,
      total,
      totalPercent: percentOf(kpi, assignment.baselines[0], assignment.targets[0], total, settings),
      remark: notes[0]?.note ?? null,
    });
  }

  const columns = [...below.values()].sort((a, b) => a.name.localeCompare(b.name)).map((item) => ({ key: item.id, label: item.name }));
  // A bottom office's own column carries its name; a parent's says it is its own work
  if (hasOwnWork) columns.push({ key: ownKey, label: below.size > 0 ? `${contract.office.name} (own)` : contract.office.name, isOwn: true });
  return { contract: contractRef(contract), columns, showTotal: columns.length > 1, rows };
};

export default { listPerformanceOffices, getPerformanceSheet, getYearReport };
