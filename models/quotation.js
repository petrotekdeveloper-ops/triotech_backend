const mongoose = require('mongoose');

const customerDetailsSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    trn: { type: String, default: '', trim: true },
    phone: { type: String, default: '', trim: true },
    mobile: { type: String, default: '', trim: true },
    email: { type: String, default: '', trim: true },
    address: { type: String, default: '', trim: true },
  },
  { _id: false }
);

const quotationItemSchema = new mongoose.Schema(
  {
    itemCode: { type: String, required: true, trim: true },
    item: { type: String, required: true, trim: true },
    itemQuantity: { type: String, required: true, trim: true },
    itemUnitPrice: { type: String, required: true, trim: true },
    itemTotalPrice: { type: String, required: true, trim: true },
  },
  { _id: false }
);

const quotationSchema = new mongoose.Schema(
  {
    date: { type: Date, required: true },
    salesUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    quoteNo: { type: String, required: true, trim: true },
    ref: { type: String, required: true, trim: true },
    trn: { type: String, required: true, trim: true },
    customerDetails: {
      type: [customerDetailsSchema],
      required: true,
      validate: [(value) => value.length > 0, 'customerDetails is required'],
    },
    quotationItems: {
      type: [quotationItemSchema],
      required: true,
      validate: [(value) => value.length > 0, 'quotationItems is required'],
    },
    subTotal: { type: String, required: true, trim: true },
    total: { type: String, required: true, trim: true },
    totalWords: { type: String, required: true, trim: true },
  },
  { timestamps: true }
);

quotationSchema.index({ salesUserId: 1, date: -1 });

module.exports = mongoose.model('Quotation', quotationSchema);
