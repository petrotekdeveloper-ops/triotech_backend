/**
 * Creates a default approved production user if the phone is not taken.
 * Usage: node scripts/seedProductionUser.js
 */
require('dotenv').config();
const mongoose = require('mongoose');
const bcrypt = require('bcrypt');
const User = require('../models/User');

const DEFAULT_USER = {
  name: 'Production User',
  phone: '9000000001',
  password: 'production123',
  designation: 'production',
  approvalStatus: 'approved',
};

async function main() {
  if (!process.env.MONGODB_URI) {
    throw new Error('MONGODB_URI is not set');
  }

  await mongoose.connect(process.env.MONGODB_URI);

  const existing = await User.findOne({ phone: DEFAULT_USER.phone });
  if (existing) {
    console.log('Production user already exists:', existing.phone, `(${existing.designation})`);
    await mongoose.disconnect();
    return;
  }

  const hashed = await bcrypt.hash(DEFAULT_USER.password, 10);
  const user = await User.create({
    ...DEFAULT_USER,
    password: hashed,
  });

  console.log('Created production user:');
  console.log('  Phone:', user.phone);
  console.log('  Password:', DEFAULT_USER.password);
  console.log('  Designation:', user.designation);
  console.log('  Status:', user.approvalStatus);

  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
