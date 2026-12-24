import CustomSelect from '../../../shared/components/ui/CustomSelect';
import { Field } from '../../02-offices/components/FormParts';
import { SHARE_METHOD_WORDS, shareMethodOptions } from '../lib/contractRules';

/**
 * How the office above shares a KPI with the offices below it. Fixed once a contract holding the KPI was sent.
 */
const ShareMethodField = ({ parent, fromOffice, value, onChange }) => {
  const { sharing } = parent;
  const hint = sharing.locked
    ? `${fromOffice.name} shares this KPI ${SHARE_METHOD_WORDS[sharing.method].toLowerCase()}, because a contract holding it was already sent. Every office below gets it the same way.`
    : sharing.divisible
      ? 'Equally divides the target between the offices below, Fully gives each office the same target, Custom lets you set each target yourself. The targets of the offices below add up to the target above. Once a contract with this KPI is sent, the choice stays for every office below.'
      : 'This KPI cannot be divided between offices, so every office below gets the same target as the office above.';

  return (
    <Field label="How the Target Is Shared" required group hint={hint}>
      <CustomSelect compact options={shareMethodOptions(sharing)} value={value} onChange={onChange} placeholder="Choose how" />
    </Field>
  );
};

export default ShareMethodField;
