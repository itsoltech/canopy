/** A bounded gateway decision that can be shown verbatim to the calling agent. */
export class DeviceRefusal extends Error {}

export class DeviceUncertain extends DeviceRefusal {
  constructor() {
    super(
      "The Device host did not confirm the outcome. The action may have run. Inspect the device before issuing it again.",
    );
  }
}
