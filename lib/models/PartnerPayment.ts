import mongoose, { Schema, Document, Model } from 'mongoose'

export type PartnerPaymentMethod = 'CASH' | 'BANK_TRANSFER' | 'CHEQUE' | 'OTHER'

export interface IPartnerPayment extends Document {
  partner: mongoose.Types.ObjectId
  amount: number
  paymentDate: Date
  method: PartnerPaymentMethod
  reference?: string
  notes?: string
  isDeleted: boolean
  createdBy: mongoose.Types.ObjectId
  createdAt: Date
  updatedAt: Date
}

/**
 * Money handed to a partner. Deliberately separate from Expense / LedgerEntry / P&L:
 * nothing here changes any existing financial number.
 */
const PartnerPaymentSchema = new Schema<IPartnerPayment>(
  {
    partner: { type: Schema.Types.ObjectId, ref: 'Partner', required: true },
    amount: { type: Number, required: [true, 'Amount is required'], min: [0.01, 'Amount must be greater than 0'] },
    paymentDate: { type: Date, required: [true, 'Payment date is required'] },
    method: {
      type: String,
      enum: ['CASH', 'BANK_TRANSFER', 'CHEQUE', 'OTHER'],
      default: 'CASH',
      required: true,
    },
    reference: { type: String, trim: true },
    notes: { type: String, trim: true },
    isDeleted: { type: Boolean, default: false },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true }
)

PartnerPaymentSchema.index({ partner: 1, paymentDate: -1 })
PartnerPaymentSchema.index({ isDeleted: 1 })

const PartnerPayment: Model<IPartnerPayment> =
  mongoose.models.PartnerPayment ||
  mongoose.model<IPartnerPayment>('PartnerPayment', PartnerPaymentSchema)

export default PartnerPayment
