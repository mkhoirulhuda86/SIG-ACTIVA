export type SelectableAgentDevice = {
  id: string;
  name: string;
  revokedAt?: string | Date | null;
};

/** Readiness and revocation are distinct: an offline paired device can receive a queued job. */
export function selectableAgentDevices<T extends SelectableAgentDevice>(devices: readonly T[], eligibleIds?: readonly string[]) {
  const allowed = eligibleIds ? new Set(eligibleIds) : null;
  return devices.filter(device=>!device.revokedAt && (!allowed || allowed.has(device.id)));
}

export function hasSelectedAgentDevice<T extends SelectableAgentDevice>(devices: readonly T[], value: string) {
  return value!=='' && devices.some(device=>device.id===value && !device.revokedAt);
}
