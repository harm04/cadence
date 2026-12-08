import {
  Activity,
  Calendar,
  Cog,
  Briefcase,
  File,
  Globe,
  Link as LinkIcon,
  List,
  MessageCircle,
  PanelsTopLeft,
  User,
  type LucideIcon,
} from 'lucide-react';
import type { NavIcon as NavIconKey } from '@/lib/nav';

/** Sidebar icons, matched to the prototype's line icons. */
const ICONS: Record<NavIconKey, LucideIcon> = {
  today: Activity,
  tracker: PanelsTopLeft,
  weekly: Calendar,
  weeklyLinks: LinkIcon,
  chat: MessageCircle,
  client360: User,
  reports: File,
  portal: Globe,
  rules: List,
  ops: Activity,
  manage: Cog,
  hiring: Briefcase,
};

export function NavIcon({ name }: { name: NavIconKey }) {
  const Icon = ICONS[name];
  return <Icon strokeWidth={2} aria-hidden="true" />;
}
