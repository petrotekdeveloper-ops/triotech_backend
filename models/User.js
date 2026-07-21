const mongoose = require('mongoose');

const APPROVAL_STATUSES = ['pending', 'approved', 'rejected'];
const DESIGNATIONS = ['sales', 'production'];

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },
    phone: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    email: {
      type: String,
      trim: true,
      default: undefined,
    },
    dob: {
      type: Date,
      default: undefined,
    },
    designation: {
      type: String,
      enum: DESIGNATIONS,
      default: 'sales',
    },
    password: {
      type: String,
      required: true,
      select: false,
    },
    approvalStatus: {
      type: String,
      enum: APPROVAL_STATUSES,
      default: 'pending',
    },
  },
  { timestamps: true }
);

userSchema.methods.toSafeObject = function toSafeObject() {
  const obj = this.toObject({ virtuals: true });
  delete obj.password;
  return obj;
};

/** Legacy rows without approvalStatus are treated as approved. */
userSchema.statics.getEffectiveApprovalStatus = function getEffectiveApprovalStatus(user) {
  if (!user) return null;
  if (user.approvalStatus == null || user.approvalStatus === '') {
    return 'approved';
  }
  return user.approvalStatus;
};

module.exports = mongoose.model('User', userSchema);
module.exports.APPROVAL_STATUSES = APPROVAL_STATUSES;
module.exports.DESIGNATIONS = DESIGNATIONS;
