import { ratioText } from '../../../shared/lib/ratio';
import { optionLabel } from '../../10-system/lib/settingValues';

const BASELINE_WORDS = { UNKNOWN: 'Unknown', PENDING_VERIFICATION: 'Pending verification' };

export const BASELINE_OPTIONS = [
  { value: 'KNOWN', label: 'Known value' },
  { value: 'UNKNOWN', label: 'Unknown' },
  { value: 'PENDING_VERIFICATION', label: 'Pending verification' },
];

export const SHARE_METHOD_WORDS = { EQUAL: 'Equally', FULL: 'Fully', CUSTOM: 'Custom' };

const APPROVED_STATUSES = ['APPROVED', 'ACKNOWLEDGED'];
const STATUS_WORDS = { SUBMITTED: 'Awaiting signature', ACKNOWLEDGED: 'Accepted' };

// Reddish, for rows that were rejected and are waiting for the office above
export const REJECTED_ROW = 'bg-red-50 hover:bg-red-100 dark:bg-red-950/30 dark:hover:bg-red-950/50';
const OPEN_STATUSES = ['DRAFT', 'REJECTED'];

// A draft was never assigned, so the office that builds it can still change it or delete it
export const isUnassignedDraft = (contract) => contract.status === 'DRAFT' && ['SENT', 'STAFF', 'SELF'].includes(contract.direction ?? 'SENT');

export const isOpen = (record) => OPEN_STATUSES.includes(record.status);

// A staff contract is given by an office to one person working in it
export const isStaffContract = (contract) => Boolean(contract?.personId ?? contract?.person);
export const personName = (person) => (person ? [person.firstName, person.middleName, person.lastName].filter(Boolean).join(' ') : '');

// Who a contract is for: the person of a staff contract, otherwise the office
export const holderName = (contract) => (isStaffContract(contract) ? personName(contract.person) : contract.office.name);

/**
 * Whether the person signs a contract or flags its KPIs. The backend decides, because only the receiving side may:
 * the person a staff contract is for, or the receiving office itself, and never the office that sent it or, where
 * separate approvers are required, the person who created it.
 */
export const canReceive = (contract) => Boolean(contract.canSign);

/**
 * What can be done to one KPI of a contract right now: the office above edits or cancels it while the contract is
 * with them; the receiving side flags it while the contract waits for its signature.
 */
export const assignmentActions = (can, assignment, contract, isClosed) => ({
  change: !isClosed && can('contract:manage') && isOpen(assignment),
  flag: !isClosed && canReceive(contract) && contract.status === 'SUBMITTED' && assignment.status === 'SUBMITTED',
});
export const isApproved = (assignment) => APPROVED_STATUSES.includes(assignment.status);
export const rejectedRow = (record) => (record.status === 'REJECTED' ? REJECTED_ROW : '');
export const isFlagged = (assignment) => assignment.status !== 'CANCELLED' && Boolean(assignment.reviewComment);
export const flaggedCount = (contract) => contract.assignments.filter(isFlagged).length;
export const statusLabel = (status) => STATUS_WORDS[status] ?? optionLabel(status);
export const usesLevels = (kpi) => kpi.measurementType === 'STAGE' || kpi.measurementType === 'CATEGORY';

const onlyLive = (contract) => contract.assignments.filter((assignment) => assignment.status !== 'CANCELLED');

/**
 * What has to happen next on a contract, in plain words.
 */
export const nextStep = (contract) => {
  const issuer = contract.assigningOffice?.name ?? 'The university';
  const holder = holderName(contract);
  if (contract.status === 'SUBMITTED') return flaggedCount(contract) > 0 ? `${flaggedCount(contract)} KPI(s) flagged. ${holder} rejects the contract, or removes the flags to sign it.` : `${holder} reviews it, then accepts and signs it, or flags KPIs and rejects it.`;
  if (contract.status === 'SIGNED') return isStaffContract(contract) ? `This contract is signed. ${holder} reports results on it under My Contract.` : 'This contract is signed. Its KPIs can now pass down to the offices below.';
  if (contract.status === 'REJECTED') return `${issuer} corrects the contract and assigns it again.`;
  if (contract.status !== 'DRAFT') return '';
  if (onlyLive(contract).length === 0) return `${issuer} adds the KPIs of this contract.`;
  if (!contract.isWeightBalanced) return `Make the weights total ${contract.requiredTotalWeight}. They now total ${contract.totalWeight}.`;
  if (!contract.assigningOfficeId) return `${contract.office.name} approves and signs its self contract.`;
  return `${issuer} assigns the contract to ${holder}.`;
};

// Shared equally or fully, the server works the target out, so none is sent
const targetIsWorkedOut = (form) => form.shareMethod === 'EQUAL' || form.shareMethod === 'FULL';

// Levels come from dropdowns, which a browser's required check cannot cover
export const hasLevels = (kpi, form) => !usesLevels(kpi) || Boolean((targetIsWorkedOut(form) || form.target.scaleLevelId) && (form.baselineStatus !== 'KNOWN' || form.baseline.scaleLevelId));

/**
 * Why a selected KPI cannot go on this contract, or null when it can.
 */
export const blockedReason = (contract, kpi) => {
  if (onlyLive(contract).some((assignment) => assignment.kpi.id === kpi.id)) return 'Already on this contract.';
  if (!kpi.isActive) return 'This KPI is archived.';
  return contract.assigningOfficeId ? `${contract.assigningOffice.name} has not signed this KPI yet.` : null;
};

/**
 * A baseline or target as people read it, following the KPI's measurement type. `withUnit` false leaves the unit
 * out, for tables with a Unit column.
 */
export const measureText = (kpi, row, withUnit = true) => {
  if (!row) return '-';
  if (BASELINE_WORDS[row.baselineStatus]) return BASELINE_WORDS[row.baselineStatus];
  if (row.scaleLevel) return row.scaleLevel.name;
  if (row.value === null || row.value === undefined) return '-';
  // A ratio entered as two numbers reads with 1 on the left: 1:45
  if (kpi.measurementType === 'RATIO' && row.numerator !== null && row.numerator !== undefined && row.denominator !== null && row.denominator !== undefined) return ratioText(row.numerator, row.denominator);

  const value = Number(row.value);
  if (!withUnit) return String(value);
  if (kpi.measurementType === 'PERCENTAGE') return `${value}%`;
  if (kpi.measurementType === 'MONEY') return `${value} ${kpi.currency?.code ?? ''}`.trim();
  return `${value} ${kpi.unit?.symbol ?? ''}`.trim();
};

/**
 * Who can get a new contract this year, in two separate lists: the offices the server offers (directly below the
 * person's own office, or their own top office), and the people working in the person's own office for a staff
 * contract. Those already holding a contract are left out. Each value says which it is.
 */
export const contractHolderOptions = (offices, people, contracts) => {
  const officesTaken = new Set(contracts.filter((contract) => !isStaffContract(contract)).map((contract) => contract.officeId));
  const peopleTaken = new Set(contracts.filter(isStaffContract).map((contract) => `${contract.personId}:${contract.officeId}`));
  return {
    offices: offices.filter((office) => !officesTaken.has(office.id)).map((office) => ({ value: `office:${office.id}`, label: office.name })),
    people: people
      .filter((person) => !peopleTaken.has(`${person.id}:${person.officeId}`))
      .map((person) => ({ value: `person:${person.id}:${person.officeId}`, label: `${person.name}${person.isYou ? ' (you)' : ''}, ${person.position ?? 'Staff'}, ${person.officeName}` })),
  };
};

// The request body for a holder chosen from contractHolderOptions
export const holderPayload = (value) => {
  const [kind, id, officeId] = value.split(':');
  return kind === 'person' ? { personId: id, officeId } : { officeId: id };
};

// The contract a contract's KPIs come from: the office above, or for a staff contract the office's own contract
export const sourceContractOf = (contract, contracts) =>
  isStaffContract(contract) ? contracts.find((candidate) => !isStaffContract(candidate) && candidate.officeId === contract.officeId) : contracts.find((candidate) => !isStaffContract(candidate) && candidate.officeId === contract.assigningOfficeId);

/**
 * What can still be added to a contract: for the top office any active KPI, for the others only what the office
 * directly above already has approved. Each choice remembers the assignment it cascades from.
 */
export const assignableKpis = (contract, kpis, parentContract) => {
  const taken = new Set(onlyLive(contract).map((assignment) => assignment.kpi.id));
  if (!contract.assigningOfficeId) return kpis.filter((kpi) => kpi.isActive && !taken.has(kpi.id)).map((kpi) => ({ kpi, parent: null }));

  const byId = new Map(kpis.map((kpi) => [kpi.id, kpi]));
  return (parentContract?.assignments ?? [])
    .filter((parent) => APPROVED_STATUSES.includes(parent.status) && !taken.has(parent.kpi.id) && byId.get(parent.kpi.id)?.isActive)
    .map((parent) => ({ kpi: byId.get(parent.kpi.id), parent }));
};

/**
 * An amount split evenly to two decimals. The last office takes the rounding, so the parts add up exactly.
 */
export const equalShares = (total, count) => {
  if (count === 0) return [];
  const each = Math.floor((total / count) * 100) / 100;
  const last = Math.round((total - each * (count - 1)) * 10000) / 10000;
  return [...Array(count - 1).fill(each), last];
};

// What this office was given of the KPI above it, if that KPI is shared
export const shareFor = (parent, officeId) => parent?.sharing?.offices?.find((line) => line.office.id === officeId)?.amount ?? null;

/**
 * The most an office can be given of a divided KPI: what remains, plus what it already holds on its contract.
 */
export const mostFor = (sharing, officeId) => {
  const held = sharing.offices.find((line) => line.office.id === officeId && line.assignmentId)?.amount ?? 0;
  return Math.max(0, Math.round((sharing.parentAmount - sharing.assigned + held) * 10000) / 10000);
};

const round4 = (value) => Math.round(value * 10000) / 10000;

/**
 * The ways the KPI above can be shared for an office below. Once a contract holding it was sent, only the way it was
 * sent. Equally needs a number or money KPI with a target and offices to divide it between.
 */
/**
 * The way a KPI starts out being shared: the way already chosen or sent, otherwise Fully for a KPI that cannot be
 * divided, and Custom for one that can.
 */
export const preferredShareMethod = (sharing) => {
  if (!sharing) return '';
  if (sharing.locked) return sharing.method;
  if (!sharing.divisible) return 'FULL';
  return sharing.method ?? 'CUSTOM';
};

export const shareMethodOptions = (sharing) => {
  if (!sharing) return [];
  if (sharing.locked) return [{ value: sharing.method, label: SHARE_METHOD_WORDS[sharing.method] }];
  // A KPI that cannot be divided has one target for every office below, so Fully is its only way
  if (!sharing.divisible) return [{ value: 'FULL', label: 'Fully - every office below gets the same target' }];
  const canDivide = sharing.parentAmount > 0 && sharing.officesBelow.length > 0;
  return [
    ...(canDivide ? [{ value: 'EQUAL', label: `Equally - the target divided between the ${sharing.officesBelow.length} offices below` }] : []),
    { value: 'FULL', label: 'Fully - every office below gets the same target' },
    { value: 'CUSTOM', label: 'Custom - set the target yourself' },
  ];
};

export const equalAmountFor = (sharing, officeId) => {
  if (sharing.equalAmounts?.[officeId] !== undefined) return sharing.equalAmounts[officeId];
  const index = sharing.officesBelow.findIndex((office) => office.id === officeId);
  return index < 0 ? null : equalShares(sharing.parentAmount, sharing.officesBelow.length)[index];
};

/**
 * The target an office gets when the KPI above is shared equally or fully, worked out as the server does: its part of
 * the target above, or the same target as above. Null for Custom, where the target is entered.
 */
export const sharedTarget = (kpi, parent, method, form, officeId) => {
  if (!parent?.sharing || !method || method === 'CUSTOM') return null;
  const { sharing } = parent;
  if (method === 'FULL') return { text: `${measureText(kpi, parent.target, false)}, the same as the office above` };

  const amount = equalAmountFor(sharing, officeId);
  if (amount === null) return { problem: 'This office is not an active office directly below, so it has no equal share.' };
  return { text: `${measureText(kpi, { value: amount }, false)}, its equal part of ${measureText(kpi, parent.target, false)}`, amount, value: amount };
};

/**
 * What the office's own baseline and target make of the improvement, as the contract will show it: the target less the
 * baseline, or the reverse where lower is better. Null where it cannot be worked out yet.
 */
export const improvementPreview = (kpi, form) => {
  if (!['NUMBER', 'MONEY', 'PERCENTAGE', 'RATIO'].includes(kpi.measurementType)) return null;
  const number = (measure) => {
    if (usesParts(kpi, measure, true)) return Number(measure.denominator) ? Number(measure.numerator) / Number(measure.denominator) : null;
    return measure.value === '' ? null : Number(measure.value);
  };
  const end = number(form.target);
  if (end === null || Number.isNaN(end)) return null;
  if (form.baselineStatus !== 'KNOWN') return { text: 'Not worked out, because the baseline is unknown.' };
  const start = number(form.baseline);
  if (start === null || Number.isNaN(start)) return null;
  const value = round4(kpi.direction === 'LOWER_IS_BETTER' ? start - end : end - start);
  return { text: `${measureText(kpi, { value }, false)} (${kpi.direction === 'LOWER_IS_BETTER' ? 'baseline less target' : 'target less baseline'})`, value };
};

/**
 * An office reports a KPI as often as the office above, or more often. Custom periods only follow Custom.
 */
export const frequencyChoices = (usable, frequencies, aboveFrequencyId) => {
  if (!aboveFrequencyId) return usable;
  const above = frequencies.find((frequency) => frequency.id === aboveFrequencyId);
  return usable.filter((frequency) => frequency.id === aboveFrequencyId || (above?.intervalMonths && frequency.intervalMonths && frequency.intervalMonths < above.intervalMonths));
};

const text = (value) => (value === null || value === undefined ? '' : String(Number(value)));

const startMeasure = (row) => ({ value: text(row?.value), numerator: text(row?.numerator), denominator: text(row?.denominator), scaleLevelId: row?.scaleLevelId ?? '' });

// Below the top office the KPI starts from the way the office above already shares it, if it chose one
export const defaultsForKpi = (kpi, parent) => ({
  reportingFrequencyId: parent?.reportingFrequencyId ?? kpi?.defaultFrequencyId ?? '',
  ...(parent && { shareMethod: preferredShareMethod(parent.sharing) }),
  baselineStatus: 'KNOWN',
  justification: '',
  baseline: startMeasure(),
  target: startMeasure(),
  weight: '',
});

export const formFromAssignment = (assignment, parent) => ({
  reportingFrequencyId: assignment.reportingFrequencyId,
  ...(parent && { shareMethod: preferredShareMethod(parent.sharing) || 'CUSTOM' }),
  baselineStatus: assignment.baseline.baselineStatus === 'VERIFIED' ? 'KNOWN' : assignment.baseline.baselineStatus,
  justification: assignment.baseline.unknownJustification ?? '',
  baseline: startMeasure(assignment.baseline),
  target: startMeasure(assignment.target),
  weight: text(assignment.weight),
});

/**
 * A percentage is one box (12 for 12%). A ratio's baseline and target are two, so its direction cannot be entered
 * backwards: what is counted over what it is out of. One saved earlier as a single value stays one box.
 */
export const usesParts = (kpi, measure, withParts) => withParts && kpi.measurementType === 'RATIO' && (measure.numerator !== '' || measure.denominator !== '' || measure.value === '');

const measurePayload = (kpi, measure, withParts = false) => {
  if (usesLevels(kpi)) return { scaleLevelId: measure.scaleLevelId };
  if (usesParts(kpi, measure, withParts)) return { numerator: Number(measure.numerator), denominator: Number(measure.denominator) };
  return { value: Number(measure.value) };
};

const baselinePayload = (kpi, form) =>
  form.baselineStatus === 'KNOWN' ? { status: 'KNOWN', ...measurePayload(kpi, form.baseline, true) } : { status: form.baselineStatus, justification: form.justification };

export const assignmentPayload = (kpi, form) => ({
  reportingFrequencyId: form.reportingFrequencyId,
  ...(form.shareMethod !== undefined && { shareMethod: form.shareMethod }),
  baseline: baselinePayload(kpi, form),
  ...(!targetIsWorkedOut(form) && { target: measurePayload(kpi, form.target, true) }),
  weight: Number(form.weight),
});

/**
 * Only what changed, because saving a baseline again sends it back to unverified.
 */
export const changedPayload = (kpi, form, start) => {
  const before = assignmentPayload(kpi, start);
  return Object.fromEntries(Object.entries(assignmentPayload(kpi, form)).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(before[key])));
};

/**
 * The ratio a baseline's two parts come to, or null until they can be worked out.
 */
export const ratioPreview = ({ numerator, denominator }) => (numerator === '' || !Number(denominator) ? null : String(Math.round((Number(numerator) / Number(denominator)) * 10000) / 10000));
