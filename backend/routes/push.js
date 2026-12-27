const express = require("express");
const PushSubscription = require("../models/pushSubscription");
const { authenticateToken } = require("../middleware/authMiddleware");
const { getPublicKey } = require("../services/pushService");

// The server POSTs to whatever endpoint is stored, so only real browser push
// services are accepted. Otherwise a user could aim it at internal addresses.
const PUSH_HOSTS = [
  "fcm.googleapis.com",
  "push.services.mozilla.com",
  "push.apple.com",
  "notify.windows.com",
];

const isPushEndpoint = (value) => {
  if (typeof value !== "string" || value.length > 1000) return false;
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      !url.port &&
      PUSH_HOSTS.some((h) => url.hostname === h || url.hostname.endsWith(`.${h}`))
    );
  } catch {
    return false;
  }
};

const isKey = (value, max) =>
  typeof value === "string" && value.length <= max && /^[A-Za-z0-9_-]+=*$/.test(value);

const createPushRouter = ({ Model = PushSubscription, auth = authenticateToken } = {}) => {
  const router = express.Router();

  router.get("/key", (req, res) => {
    const publicKey = getPublicKey();
    if (!publicKey) {
      return res.status(503).json({ message: "Notifications are not set up on the server." });
    }
    return res.json({ publicKey });
  });

  router.post("/subscribe", auth, async (req, res, next) => {
    try {
      const { matchId, subscription } = req.body || {};
      const { endpoint, keys } = subscription || {};
      if (
        !["demo", "real"].includes(matchId) ||
        !isPushEndpoint(endpoint) ||
        !isKey(keys?.p256dh, 200) ||
        !isKey(keys?.auth, 100)
      ) {
        return res.status(400).json({ message: "Invalid subscription." });
      }
      await Model.updateOne(
        { endpoint },
        { $set: { user: req.user._id, matchId, keys: { p256dh: keys.p256dh, auth: keys.auth } } },
        { upsert: true },
      );
      return res.status(201).json({ message: "Wicket alerts are on." });
    } catch (error) {
      next(error);
    }
  });

  router.post("/unsubscribe", auth, async (req, res, next) => {
    try {
      const { endpoint } = req.body || {};
      if (typeof endpoint !== "string") {
        return res.status(400).json({ message: "endpoint is required." });
      }
      await Model.deleteOne({ endpoint, user: req.user._id });
      return res.json({ message: "Wicket alerts are off." });
    } catch (error) {
      next(error);
    }
  });

  return router;
};

module.exports = createPushRouter();
module.exports.createPushRouter = createPushRouter;
module.exports.isPushEndpoint = isPushEndpoint;
