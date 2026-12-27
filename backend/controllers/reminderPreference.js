import User from '../models/User.js';

export const allowedIds = () => (process.env.REMINDER_USER_IDS || '')
  .split(',').map(id => id.trim().toLowerCase()).filter(Boolean);

export async function reminderPreference(req, res, next) {
  try {
    const id = req.user.id;
    const available = allowedIds().includes(id);
    res.set('Cache-Control', 'no-store');
    let user;
    if (req.method === 'PUT') {
      const enabled = req.body?.enabled;
      if (!req.is('application/json') || typeof enabled !== 'boolean')
        return res.status(400).json({ error: 'Expected a boolean enabled field' });
      if (enabled && !available) return res.sendStatus(403);
      user = await User.findByIdAndUpdate(id, { $set: { reminderEnabled: enabled } },
        { new: true, projection: { reminderEnabled: 1 } });
    } else {
      user = await User.findById(id, 'reminderEnabled');
    }
    if (!user) return res.sendStatus(404);
    return res.json({ available, enabled: !!user.reminderEnabled });
  } catch (error) { next(error); }
}
