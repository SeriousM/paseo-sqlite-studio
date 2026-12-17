import { type PluginSurfaceProps, useSettings } from "@getpaseo/plugin/client";
import { SettingsCard, SettingsSection, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import { viewerSettings } from "../shared/settings";

export function SqliteSettingsScreen(_props: PluginSurfaceProps) {
  const settings = useSettings(viewerSettings);
  const ready = settings.status === "ready";
  return (
    <SettingsSection title="Agents">
      <SettingsCard>
        <SettingsSwitch
          label="Give agents SQLite tools"
          hint="Agents on this host get sqlite_schema and sqlite_query. Both open files read-only; results go to the agent's provider. Agents already running keep the tools they started with."
          value={ready ? settings.values.agentTools : true}
          disabled={!ready || settings.saving}
          onValueChange={(agentTools) => {
            if (settings.status === "ready") void settings.save({ ...settings.values, agentTools }, settings.revision);
          }}
          error={settings.saveError}
        />
      </SettingsCard>
    </SettingsSection>
  );
}
