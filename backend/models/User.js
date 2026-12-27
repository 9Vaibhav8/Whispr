import mongoose from 'mongoose';

const userSchema = new mongoose.Schema({
  reminderEnabled: { type: Boolean, default: false },
  reminderDay: { type: String, select: false },
  reminderStatus: { type: String, select: false },
  reminderMessageId: { type: String, select: false },
  username: { type: String, required: true},
  email:    { type: String, required: true, unique: true },
  password: { type: String, required: true }
}, { timestamps: true });

const User = mongoose.model('User', userSchema);
export default User; 
