import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { SqliteFilePanel } from "./client/file-panel";
import { SqliteScreen } from "./client/sqlite-screen";
import { SqliteSettingsScreen } from "./client/settings-screen";
import { sqliteAttachments } from "./shared/attachment";
import { DATABASE_EXTENSIONS } from "./shared/databases";

function SqliteSidebarItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
  return (
    <SidebarRow
      icon="Database"
      active={currentScreen?.screenId === "sqlite"}
      onPress={() => openScreen({ screenId: "sqlite" })}
    />
  );
}

export default function contribute(client: PluginClientContext) {
  const cleanups: Array<() => void> = [
    client.addScreen({ id: "sqlite", title: "SQLite Studio", Component: SqliteScreen }),
    client.addSidebarHeaderItem({ id: "sqlite", title: "SQLite Studio", Component: SqliteSidebarItem }),
    client.addAction({
      id: "open",
      title: "Open SQLite Studio",
      icon: "Database",
      context: "global",
      run: ({ openScreen }) => openScreen({ screenId: "sqlite" }),
    }),
    // Handled by the SQL console while it is mounted; rebindable in Settings > Shortcuts.
    client.addAction({ id: "sql.run", title: "Run SQL statement", icon: "Play", context: "global" }),
    client.addKeybinding({ action: "sql.run", combo: "Mod+Enter", when: { scope: "sql-console" } }),
    client.addCommandCenterItem({
      id: "open-sqlite-database",
      action: "open",
      keywords: ["sqlite", "studio", "database", "db", "table", "schema", "query"],
    }),
    client.addAttachmentSource(sqliteAttachments),
    client.addFilePanel({
      id: "sqlite-viewer",
      title: "SQLite Studio",
      icon: "Database",
      files: { extensions: DATABASE_EXTENSIONS },
      Component: SqliteFilePanel,
    }),
    client.addSettingsScreen({ id: "settings", title: "SQLite Studio", icon: "Database", Component: SqliteSettingsScreen }),
  ];

  return () => {
    for (const cleanup of cleanups) cleanup();
  };
}
