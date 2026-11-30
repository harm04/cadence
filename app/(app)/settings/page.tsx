import { redirect } from 'next/navigation';

/**
 * Settings live in Manage (QA item 27): team, passwords and AI keys are on
 * Manage > Team. Old links and bookmarks to /settings land there.
 */
export default function SettingsPage() {
  redirect('/manage?tab=team');
}
