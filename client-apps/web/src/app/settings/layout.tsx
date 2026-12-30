import { SettingsArea } from "@/domain/_shared/layout/SettingsArea";

/**
 * Every settings page stands in the Settings area: its list of pages beside
 * the page, in the kit's wide `PageFrame`. The desktop app's
 * `SettingsLayout` draws the same parts.
 */
export default function SettingsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <SettingsArea>{children}</SettingsArea>;
}
