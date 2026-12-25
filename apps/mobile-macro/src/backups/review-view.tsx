import { AppButton, AppText, ListRow, Section } from '@macrotracker/native-ui';
import { formatNumber } from '../ui/format';
import type { Review } from './replacing';
import { counted, countedRows, KINDS, moment } from './words';

/** What's in a file beside what's in the account, and what replacing would do. */
export function ReviewView({
  review: { file, here, replacement, written, deleted, nothing, unrelated },
  changed,
  onReplace,
  onClose,
}: {
  review: Review;
  /** The account isn't what was shown here before. */
  changed: boolean;
  onReplace: () => void;
  onClose: () => void;
}) {
  const { counts, unreadable, stars } = replacement;
  const kinds = KINDS.filter((k) => counts[k.table] + here.rows[k.table].length > 0);
  const profileGoes = here.rows.user_profile.length > 0 && counts.user_profile === 0;
  return (
    <>
      {changed ? (
        <Section>
          <ListRow
            testID="backups-changed"
            title="Your Account Changed"
            subtitle="Nothing was replaced. Something was added or changed since you looked. These are the new figures."
          />
        </Section>
      ) : null}
      <Section
        footer={
          unrelated ? 'Nothing that’s in your account now is in this file. Make sure it’s yours.' : undefined
        }
      >
        <ListRow title="File From" value={moment(file.exported_at)} testID="backups-file-date" />
      </Section>
      <Section title="In the File and in Your Account">
        {kinds.map((k) => (
          <ListRow
            key={k.table}
            title={k.title}
            subtitle={`${formatNumber(counts[k.table])} in the file, ${formatNumber(
              here.rows[k.table].length,
            )} in your account`}
          />
        ))}
        <ListRow
          title="Stars on Built-In Foods"
          subtitle={`${formatNumber(stars.length)} in the file, ${formatNumber(here.stars.length)} on this phone`}
        />
        {profileGoes ? (
          <ListRow title="Profile" subtitle="Not in the file: yours would be deleted" tone="destructive" />
        ) : null}
      </Section>
      {unreadable.length > 0 ? (
        <Section
          title="Can’t Be Read"
          footer="These are left out. Where your account has its own version of one, that stays."
        >
          {unreadable.map((u) => (
            <ListRow key={u.table} title={countedRows(u.table, u.count)} />
          ))}
        </Section>
      ) : null}
      {nothing ? (
        <>
          <AppText color="secondaryLabel" style={{ paddingHorizontal: 16 }}>
            Your account already has exactly what’s in this file. There’s nothing to replace.
          </AppText>
          <AppButton title="Done" kind="tinted" onPress={onClose} />
        </>
      ) : (
        <>
          <Section
            title="What Would Change"
            footer="Your account becomes what’s in the file: here, on the web, in the old app and on every phone. What you added since the file was made goes. Fitness and progress photos aren’t touched."
          >
            <ListRow title={`${counted(written, 'item', 'items')} added or changed`} />
            <ListRow title={`${counted(deleted, 'item', 'items')} deleted`} />
          </Section>
          <AppButton title="Replace Everything" destructive testID="backups-replace" onPress={onReplace} />
          <AppButton title="Cancel" kind="plain" onPress={onClose} />
        </>
      )}
    </>
  );
}
