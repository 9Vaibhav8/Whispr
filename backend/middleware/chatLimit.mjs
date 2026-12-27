// Single-process rolling window. Keep only timestamps, never prompt text.
export function createChatLimit(now = Date.now) {
  const history = new Map();
  const windowMs = 60_000;
  return (req, res, next) => {
    const id = req.user?.id;
    if (!id) return res.status(401).json({ error: 'Sign in to chat.' });
    const time = now();
    const recent = (history.get(id) || []).filter(t => t > time - windowMs);
    if (recent.length >= 10) {
      const seconds = Math.ceil((recent[0] + windowMs - time) / 1000);
      res.set('Retry-After', String(seconds));
      return res.status(429).json({ error: 'Chat limit reached.', retryAfter: seconds });
    }
    recent.push(time);
    history.set(id, recent);
    setTimeout(() => {
      if (history.get(id) === recent) history.delete(id);
    }, windowMs).unref();
    return next();
  };
}
