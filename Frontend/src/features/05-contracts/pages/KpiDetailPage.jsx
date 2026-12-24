import { ArrowLeft, BadgeCheck, Flag } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';

import { Badge } from '../../../shared/components/ui/Badge';
import { apiErrorMessage } from '../../../shared/lib/apiError';
import { formatDate } from '../../02-offices/lib/officeTree';
import { unitText } from '../../07-performance/lib/sheetRules';
import { useAssignment } from '../hooks/useContracts';
import { isFlagged, measureText, statusLabel } from '../lib/contractRules';

const DIRECTION = { HIGHER_IS_BETTER: 'Higher is better', LOWER_IS_BETTER: 'Lower is better', MAINTAIN: 'Keep it at the target' };
const MEASURED = { NUMBER: 'A number', PERCENTAGE: 'A percentage', RATIO: 'A ratio', STAGE: 'A stage', CATEGORY: 'A rating', MONEY: 'An amount of money' };
const ROLLUP = { SUM: 'Added up', AVERAGE: 'Averaged', LATEST: 'The latest period counts', RATIO_OF_SUMS: 'Recalculated from the totals' };
const COMBINED = {
  SUM: 'Added up',
  RATIO_OF_SUMS: 'Recalculated from the totals',
  WEIGHTED_SCORE: 'A weighted score',
  SHARE_MEETING_TARGET: 'The share of offices meeting their target',
  WEAKEST_LINK: 'The weakest office counts',
  STAGE_DISTRIBUTION: 'How the offices are spread across stages',
  DIRECT: 'Entered directly',
};
const SCORED = { TARGET: 'How far the result reaches the target', IMPROVEMENT: 'How much of the required improvement is achieved' };
const SHARE_WAYS = { EQUAL: 'The target is divided equally between the offices below', FULL: 'Every office below gets the same target', CUSTOM: 'Each office below has its own target' };

const Section = ({ title, children, className = '' }) => (
  <section className={`space-y-3 rounded-lg border border-border bg-card p-4 ${className}`}>
    <h2 className="text-sm font-semibold text-foreground">{title}</h2>
    {children}
  </section>
);

const Facts = ({ children }) => <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">{children}</dl>;

const Fact = ({ label, children, wide }) =>
  children === null || children === undefined || children === '' ? null : (
    <div className={wide ? 'sm:col-span-2' : undefined}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium text-foreground">{children}</dd>
    </div>
  );

const personName = (row) => [row?.firstName, row?.lastName].filter(Boolean).join(' ');

/**
 * One KPI of a contract on its own page: what the KPI is and how it is measured, what this contract gives it, where it
 * came from, how it is shared, and every change made to its baseline, target and weight.
 */
const KpiDetailPage = () => {
  const { contractId, assignmentId } = useParams();
  const navigate = useNavigate();
  const { data: a, isLoading, error } = useAssignment(assignmentId);
  const kpi = a?.kpi;
  const sharing = a?.sharing;
  const themePath = a?.about?.theme ? [a.about.theme.parent?.name, a.about.theme.name].filter(Boolean).join(' › ') : null;
  const holder = a?.person ? personName(a.person) : a?.office?.name;

  // Back to wherever the contract was opened from; a page opened directly goes to the contract itself
  const back = () => (window.history.length > 1 ? navigate(-1) : navigate(`/assign-kpi/${contractId}`));

  const versions = a
    ? [
        ...a.history.baselines.map((row) => ({ key: `b${row.id}`, kind: 'Baseline', row, text: measureText(kpi, row, false) })),
        ...a.history.targets.map((row) => ({ key: `t${row.id}`, kind: 'Target', row, text: measureText(kpi, row, false) })),
        ...a.history.weights.map((row) => ({ key: `w${row.id}`, kind: 'Weight', row, text: String(Number(row.weight)) })),
      ].sort((x, y) => new Date(y.row.createdAt) - new Date(x.row.createdAt))
    : [];

  return (
    <div className="flex min-h-full bg-background">
      <main className="flex min-w-0 flex-1 flex-col space-y-5 p-6">
        <div>
          <button type="button" onClick={back} className="mb-2 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-4 w-4" />
            Back to Contract
          </button>
          <h1 className="text-2xl font-bold text-foreground">{kpi?.name ?? 'KPI'}</h1>
          {a && <p className="text-sm text-muted-foreground">{[themePath, holder && `On the contract of ${holder}, ${a.fiscalYear?.name}`].filter(Boolean).join(' · ')}</p>}
        </div>

        {isLoading && <p className="text-sm text-muted-foreground">Loading the KPI...</p>}
        {error && <p className="text-sm text-red-500">{apiErrorMessage(error, 'Could not load this KPI.')}</p>}

        {a && (
          <>
            <div className="grid gap-5 lg:grid-cols-2">
              <Section title="About this KPI">
                {kpi.description && <p className="text-sm text-foreground">{kpi.description}</p>}
                <Facts>
                  <Fact label="Measured as">
                    {MEASURED[kpi.measurementType]}
                    {unitText(kpi) ? `, in ${unitText(kpi)}` : ''}
                  </Fact>
                  <Fact label="Better when">{DIRECTION[kpi.direction]}</Fact>
                  <Fact label="Periods are combined by">{ROLLUP[a.about.periodRollupMethod]}</Fact>
                  <Fact label="Offices are combined by">{COMBINED[a.about.aggregationMethod]}</Fact>
                  <Fact label="Scored on">{SCORED[a.about.scoringMethod]}</Fact>
                  <Fact label="Evidence">{kpi.requiresEvidence ? kpi.evidenceRequirement || 'Required with each result' : 'Not required'}</Fact>
                  <Fact label="Formula" wide>
                    {a.about.formula}
                  </Fact>
                  <Fact label="Data source" wide>
                    {a.about.dataSource}
                  </Fact>
                </Facts>
              </Section>

              <Section title="On this contract">
                <Facts>
                  <Fact label="Baseline">
                    <span className="inline-flex items-center gap-1">
                      {measureText(kpi, a.baseline, false)}
                      {a.baseline?.baselineStatus === 'VERIFIED' && <BadgeCheck className="h-4 w-4 text-green-700 dark:text-green-400" role="img" aria-label="Verified" />}
                    </span>
                  </Fact>
                  <Fact label="Target">{measureText(kpi, a.target, false)}</Fact>
                  <Fact label="Required improvement">{a.requiredImprovement ?? '-'}</Fact>
                  <Fact label="Weight">{a.weight ?? '-'}</Fact>
                  <Fact label="Reported">{a.reportingFrequency?.name}</Fact>
                  <Fact label="Status">
                    <Badge variant="outline">{statusLabel(a.status)}</Badge>
                  </Fact>
                </Facts>
                {a.reviewComment && (
                  <p className="flex items-start gap-1 rounded-md border border-red-500/30 bg-red-500/5 p-2 text-sm text-red-500">
                    {isFlagged(a) && <Flag className="mt-0.5 h-4 w-4 shrink-0" role="img" aria-label="Flagged" />}
                    {a.reviewComment}
                  </p>
                )}
              </Section>

              <Section title="Where it came from">
                {a.parent ? (
                  <Facts>
                    <Fact label="Given by">{a.parent.contract.office.name}</Fact>
                    <Fact label="Their target">{measureText(kpi, a.parent.targets[0], false)}</Fact>
                    <Fact label="Their baseline">{measureText(kpi, a.parent.baselines[0], false)}</Fact>
                  </Facts>
                ) : a.sourceAssignmentId ? (
                  <p className="text-sm text-foreground">The part of the office&apos;s own KPI given to this person.</p>
                ) : (
                  <p className="text-sm text-foreground">It starts here. No office above gives it.</p>
                )}
              </Section>

              {!a.person && sharing && (
                <Section title="Shared with the offices below">
                  {sharing.shareable ? (
                    <Facts>
                      <Fact label="Target to share">{sharing.parentAmount}</Fact>
                      <Fact label="Targets given to offices below">{sharing.distributed}</Fact>
                      <Fact label="Kept by this office">{sharing.retained}</Fact>
                      <Fact label="Left to give">{Math.round((sharing.parentAmount - sharing.distributed - sharing.retained) * 10000) / 10000}</Fact>
                      {sharing.heldBy?.length > 0 && <Fact label="Kept part is done by">{sharing.heldBy.map((part) => part.person.name).join(', ')}</Fact>}
                    </Facts>
                  ) : (
                    <>
                      <p className="text-sm text-foreground">{SHARE_WAYS[sharing.method] ?? 'Every office below gets the same target.'}</p>
                      {sharing.keptWhole && <p className="text-sm font-medium text-foreground">Kept by this office{sharing.heldBy?.length ? `, done by ${sharing.heldBy.map((part) => part.person.name).join(', ')}` : ', nobody holds it yet'}.</p>}
                    </>
                  )}
                  {sharing.offices?.length > 0 && (
                    <ul className="divide-y divide-border rounded-md border border-border text-sm">
                      {sharing.offices.map((line) => (
                        <li key={line.office.id} className="flex items-center justify-between gap-3 px-3 py-2">
                          <span className="text-foreground">{line.office.name}</span>
                          <span className="text-muted-foreground">
                            {line.amount !== null && line.amount !== undefined ? `${line.amount} · ` : ''}
                            {line.status ? statusLabel(line.status) : 'Planned'}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </Section>
              )}
            </div>

            <Section title="History of changes">
              {versions.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nothing has changed since it was added.</p>
              ) : (
                <div className="overflow-x-auto rounded-md border border-border">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-muted/50 text-xs text-muted-foreground">
                      <tr>
                        <th className="px-3 py-2 font-medium">What</th>
                        <th className="px-3 py-2 font-medium">Version</th>
                        <th className="px-3 py-2 font-medium">Value</th>
                        <th className="px-3 py-2 font-medium">Reason</th>
                        <th className="px-3 py-2 font-medium">Date</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {versions.map(({ key, kind, row, text }) => (
                        <tr key={key}>
                          <td className="px-3 py-2 text-foreground">{kind}</td>
                          <td className="px-3 py-2 text-foreground">
                            {row.versionNo}
                            {row.isCurrent && <span className="ml-2 rounded-full bg-primary/15 px-2 py-0.5 text-[11px] font-semibold text-primary">Current</span>}
                          </td>
                          <td className="px-3 py-2 text-foreground">{text}</td>
                          <td className="px-3 py-2 text-muted-foreground">{row.reason || '-'}</td>
                          <td className="px-3 py-2 text-muted-foreground">{formatDate(row.createdAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Section>
          </>
        )}
      </main>
    </div>
  );
};

export default KpiDetailPage;
