import { adminOnlyPage, requireHiring } from '@/lib/hiring/access';
import { PageHeader } from '@/components/shell/ShellContext';
import { EMPTY_OPENING, OpeningForm } from '@/components/hiring/OpeningForm';

export const metadata = { title: 'New opening' };

export default async function NewOpeningPage() {
  const { db, admin } = await requireHiring();
  adminOnlyPage(admin);
  const [{ data: deps }, { data: people }] = await Promise.all([db.from('hiring_departments').select('id, name').order('name'), db.from('team_public').select('id, name').eq('is_active', true).order('name')]);
  return (
    <>
      <PageHeader title="New opening" />
      <OpeningForm initial={EMPTY_OPENING} departments={deps ?? []} people={people ?? []} />
    </>
  );
}
