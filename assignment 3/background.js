chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
chrome.alarms.onAlarm.addListener(async (a) => {
  const { reminders = {} } = await chrome.storage.local.get("reminders");
  if (reminders[a.name]) chrome.notifications.create({
    type: "basic", iconUrl: "icon.png", title: "Application deadline", message: reminders[a.name] });
});
