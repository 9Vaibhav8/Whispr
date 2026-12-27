import { useEffect, useState } from 'react';
import axios from 'axios';

const endpoint = 'https://whispr-backend-cgh7.onrender.com/api/reminders';

export default function ReminderPreference() {
  const [prefs, setPrefs] = useState(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    axios.get(endpoint, { withCredentials: true, signal: controller.signal })
      .then(({ data }) => setPrefs(data))
      .catch(() => {
        if (!controller.signal.aborted) setNotice('Could not load reminder settings. Refresh to retry.');
      });
    return () => controller.abort();
  }, []);

  async function change() {
    setSaving(true);
    try {
      const { data } = await axios.put(endpoint, { enabled: !prefs.enabled }, { withCredentials: true });
      setPrefs(data);
      setNotice(data.enabled ? 'Reminder preference saved.' : 'Reminders off.');
    } catch {
      setNotice('Could not confirm your change. Refresh to check.');
    } finally { setSaving(false); }
  }

  if (prefs && !prefs.available && !prefs.enabled) return null;
  return (
    <div className="relative mx-auto mt-12 max-w-sm text-center text-sm text-purple-100">
      {prefs && <label className="inline-flex items-center gap-3 rounded-xl border border-purple-400/50 bg-slate-900/80 p-4">
        <input type="checkbox" checked={prefs.enabled} onChange={change} disabled={saving} />
        Email me at 8 PM IST if I haven’t written today.
      </label>}
      <p role="status">{saving ? 'Saving…' : notice}</p>
    </div>
  );
}
