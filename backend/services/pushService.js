const webpush = require("web-push");
const PushSubscription = require("../models/pushSubscription");

const BATCH = 50;

// Push is optional: without VAPID keys the rest of the app runs as before.
const getPublicKey = () => {
  const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY } = process.env;
  return VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY ? VAPID_PUBLIC_KEY : null;
};

const wicketPayload = (event) => ({
  title: `WICKET! ${event.wicket.playerOut || event.batsman} is out`,
  body: `${event.scoreboard.runs}/${event.scoreboard.wickets} after ${event.scoreboard.overs} overs. Bowler: ${event.bowler}`,
  tag: `wicket-${event.matchId}`,
});

// BALL_COMMITTED listener. It never rejects, so it cannot disturb the simulator.
const createWicketNotifier =
  ({ Model = PushSubscription, send } = {}) =>
  async (event) => {
    if (!event?.wicket?.isWicket || !getPublicKey()) return;
    try {
      const deliver =
        send ??
        ((subscription, payload) =>
          webpush.sendNotification(subscription, payload, {
            // A wicket alert is useless minutes later.
            TTL: 60,
            urgency: "high",
            timeout: 5000,
            vapidDetails: {
              subject: process.env.VAPID_SUBJECT || "mailto:admin@example.com",
              publicKey: process.env.VAPID_PUBLIC_KEY,
              privateKey: process.env.VAPID_PRIVATE_KEY,
            },
          }));
      const subscriptions = await Model.find({ matchId: event.matchId }).lean();
      const payload = JSON.stringify(wicketPayload(event));

      for (let i = 0; i < subscriptions.length; i += BATCH) {
        await Promise.all(
          subscriptions.slice(i, i + BATCH).map(async ({ endpoint, keys }) => {
            try {
              await deliver({ endpoint, keys }, payload);
            } catch (error) {
              // 404 and 410: the browser dropped this subscription.
              if (error.statusCode === 404 || error.statusCode === 410) {
                await Model.deleteOne({ endpoint });
              } else {
                console.error("Push error:", error.statusCode || error.message);
              }
            }
          }),
        );
      }
    } catch (error) {
      console.error("Wicket notification error:", error.message);
    }
  };

module.exports = {
  getPublicKey,
  createWicketNotifier,
  handleWicketPush: createWicketNotifier(),
};
