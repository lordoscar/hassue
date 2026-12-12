// Paste into the browser console on any page of your Home Assistant UI (logged in).
// Downloads mock.json. Save it next to preview.html.
(async () => {
  const hass = document.querySelector("home-assistant").hass;
  const ws = (type) => hass.callWS({ type });
  const [floors, areas, devices, entities] = await Promise.all([
    ws("config/floor_registry/list"), ws("config/area_registry/list"),
    ws("config/device_registry/list"), ws("config/entity_registry/list"),
  ]);
  const out = {
    registry: { floors, areas, entities, devices: devices.map((d) => ({ id: d.id, area_id: d.area_id })) },
    states: Object.values(hass.states).map(({ entity_id, state, attributes, last_changed }) => ({ entity_id, state, attributes, last_changed })),
  };
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(out, null, 1)], { type: "application/json" }));
  a.download = "mock.json";
  a.click();
})();
