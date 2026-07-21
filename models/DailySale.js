const mongoose = require('mongoose');

const dailySaleSchema = new mongoose.Schema(
  {
    salesUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    saleDate: {
      type: Date,
      required: true,
    },
    amount: {
      type: Number,
      required: true,
      min: 0,
    },
    note: {
      type: String,
      default: '',
      trim: true,
      maxlength: 2000,
    },
  },
  { timestamps: true }
);

dailySaleSchema.index({ salesUserId: 1, saleDate: -1 });

module.exports = mongoose.model('DailySale', dailySaleSchema);
