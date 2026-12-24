import { useState } from 'react';
import { CheckCircle2, Edit3, Lock, LockOpen, Undo2 } from 'lucide-react';

import Button from '../../../shared/components/ui/Button';
import { apiErrorMessage } from '../../../shared/lib/apiError';
import { formatDate } from '../../02-offices/lib/officeTree';
import { nextFiscalYear } from '../lib/fiscalYear';
import { useCan } from '../../03-access-control/hooks/useCan';
import RecordDialog from '../../04-kpi-catalog/components/RecordDialog';
import RecordTable, { IconAction } from '../../04-kpi-catalog/components/RecordTable';
import { useNotification } from '../../09-notifications/context/NotificationContext';
import { optionLabel } from '../../10-system/lib/settingValues';
import { useSaveYear, useYearStatus } from '../hooks/usePlanning';

const YEAR_FIELDS = [
  { key: 'name', label: 'Name', required: true, hint: 'For example 2019 E.C.' },
  { key: 'startDate', label: 'Start Date', type: 'date', required: true },
  { key: 'endDate', label: 'End Date', type: 'date', required: true },
];

const REASON_FIELDS = [{ key: 'reason', label: 'Reason', type: 'textarea', required: true, hint: 'Kept in the system logs.' }];

// Each status looks different, so the live year stands out at a glance
const STATUS_LOOK = {
  ACTIVE: { label: 'Active', className: 'border-emerald-600 bg-emerald-600 text-white', dot: true },
  PLANNING: { label: 'Planning', className: 'border-sky-500/50 bg-sky-500/10 text-sky-700 dark:text-sky-300' },
  CLOSED: { label: 'Closed', className: 'border-border bg-muted text-muted-foreground' },
};

const StatusBadge = ({ status }) => {
  const look = STATUS_LOOK[status] ?? { label: optionLabel(status), className: 'border-border text-foreground' };
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${look.className}`}>
      {look.dot && <span className="h-1.5 w-1.5 rounded-full bg-white" aria-hidden="true" />}
      {look.label}
    </span>
  );
};

const YearsTable = ({ years, selectedId, onSelect, isLoading, error }) => {
  const can = useCan();
  const { notify } = useNotification();
  const save = useSaveYear();
  const activate = useYearStatus('activate');
  const close = useYearStatus('close');
  const reopen = useYearStatus('reopen');
  const toPlanning = useYearStatus('planning');
  const [dialog, setDialog] = useState(null);
  const canManage = can('kpi:manage');
  const activeYear = years.find((year) => year.status === 'ACTIVE');

  const activateYear = (year) =>
    activate.mutate(
      { id: year.id },
      {
        onSuccess: () => notify(`${year.name} is now the active year.`, 'success'),
        onError: (failure) => notify(apiErrorMessage(failure, 'Could not activate this year.'), 'error'),
      }
    );

  const columns = [
    {
      label: 'Year',
      render: (row) => (
        <Button type="button" size="sm" variant={row.id === selectedId ? 'default' : 'outline'} onClick={() => onSelect(row.id)}>
          {row.name}
        </Button>
      ),
    },
    { label: 'Start', render: (row) => formatDate(row.startDate) },
    { label: 'End', render: (row) => formatDate(row.endDate) },
    { label: 'Status', render: (row) => <StatusBadge status={row.status} /> },
    { label: 'Periods', render: (row) => row.periodCount },
    { label: 'Contracts', render: (row) => row.contractCount },
    {
      label: 'Actions',
      render: (row) => (
        <div className="flex gap-2">
          {canManage && row.status === 'PLANNING' && <IconAction icon={Edit3} label={`Edit ${row.name}`} onClick={() => setDialog({ type: 'edit', year: row })} />}
          {canManage && row.status === 'PLANNING' && <IconAction icon={CheckCircle2} label={`Activate ${row.name}`} onClick={() => activateYear(row)} />}
          {canManage && row.status === 'ACTIVE' && <IconAction icon={Undo2} label={`Return ${row.name} to planning`} onClick={() => setDialog({ type: 'planning', year: row })} />}
          {canManage && row.status === 'ACTIVE' && <IconAction icon={Lock} label={`Close ${row.name}`} danger onClick={() => setDialog({ type: 'close', year: row })} />}
          {canManage && row.status === 'CLOSED' && <IconAction icon={LockOpen} label={`Reopen ${row.name}`} onClick={() => setDialog({ type: 'reopen', year: row })} />}
        </div>
      ),
    },
  ];

  return (
    <>
      {years.length > 0 &&
        (activeYear ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-emerald-600/40 bg-emerald-500/10 px-4 py-3 text-sm">
            <span className="inline-flex items-center gap-2 font-semibold text-foreground">
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-600" aria-hidden="true" />
              Active fiscal year
            </span>
            <button type="button" onClick={() => onSelect(activeYear.id)} className="text-base font-bold text-emerald-700 hover:underline dark:text-emerald-400">
              {activeYear.name}
            </button>
            <span className="text-muted-foreground">
              {formatDate(activeYear.startDate)} to {formatDate(activeYear.endDate)}
            </span>
          </div>
        ) : (
          <div className="rounded-lg border border-amber-500/50 bg-amber-500/10 px-4 py-3 text-sm text-foreground">There is no active fiscal year, so contracts and reports are on hold. Activate a planning year, or reopen a closed one.</div>
        ))}
      <RecordTable title="Fiscal Years" description="Only one year is active at a time. Closing a year makes all its data read-only; a closed year can be reopened, and an active one sent back to planning." rowClassName={(row) => (row.status === 'ACTIVE' ? 'bg-emerald-500/10' : undefined)} addLabel="Add Fiscal Year" onAdd={canManage ? () => setDialog({ type: 'edit' }) : null} columns={columns} rows={years} isLoading={isLoading} error={error} emptyText="No fiscal years yet." />

      {dialog?.type === 'edit' && <RecordDialog title={dialog.year ? 'Edit Fiscal Year' : 'Add Fiscal Year'} description="It starts in planning, so you can prepare it before it goes live." fields={YEAR_FIELDS} record={dialog.year} defaults={dialog.year ? undefined : nextFiscalYear(years)} mutation={save} onClose={() => setDialog(null)} />}
      {dialog?.type === 'planning' && <RecordDialog title={`Return ${dialog.year.name} to planning`} description="Nothing is deleted, but its contracts and reports cannot be worked on until it is activated again." fields={REASON_FIELDS} mutation={{ ...toPlanning, mutate: ({ values }, options) => toPlanning.mutate({ id: dialog.year.id, values }, options) }} submitLabel="Return to Planning" successMessage="Fiscal year is back in planning." onClose={() => { toPlanning.reset(); setDialog(null); }} />}
      {dialog?.type === 'close' && <RecordDialog title={`Close ${dialog.year.name}`} description="All its data becomes read-only until it is reopened." fields={REASON_FIELDS} mutation={{ ...close, mutate: ({ values }, options) => close.mutate({ id: dialog.year.id, values }, options) }} submitLabel="Close Year" successMessage="Fiscal year closed." onClose={() => { close.reset(); setDialog(null); }} />}
      {dialog?.type === 'reopen' && <RecordDialog title={`Reopen ${dialog.year.name}`} description="Its data becomes editable again and it becomes the active year. Another active year must be closed or returned to planning first." fields={REASON_FIELDS} mutation={{ ...reopen, mutate: ({ values }, options) => reopen.mutate({ id: dialog.year.id, values }, options) }} submitLabel="Reopen Year" successMessage="Fiscal year reopened." onClose={() => { reopen.reset(); setDialog(null); }} />}
    </>
  );
};

export default YearsTable;
