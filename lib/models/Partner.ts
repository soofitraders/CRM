import mongoose, { Schema, Document, Model } from 'mongoose'

export type PartnerStatus = 'ACTIVE' | 'INACTIVE'

export interface IPartner extends Document {
  name: string
  phone?: string
  email?: string
  address?: string
  notes?: string
  status: PartnerStatus
  createdBy: mongoose.Types.ObjectId
  createdAt: Date
  updatedAt: Date
}

const PartnerSchema = new Schema<IPartner>(
  {
    name: { type: String, required: [true, 'Name is required'], trim: true },
    phone: { type: String, trim: true },
    email: { type: String, trim: true, lowercase: true },
    address: { type: String, trim: true },
    notes: { type: String, trim: true },
    status: { type: String, enum: ['ACTIVE', 'INACTIVE'], default: 'ACTIVE', required: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true }
)

PartnerSchema.index({ name: 1 })
// Uniqueness is enforced by the database too, so two simultaneous creates cannot both succeed.
PartnerSchema.index({ name: 1 }, { unique: true, collation: { locale: 'en', strength: 2 }, name: 'name_unique_ci' })
PartnerSchema.index(
  { email: 1 },
  { unique: true, partialFilterExpression: { email: { $type: 'string' } }, name: 'email_unique' }
)
PartnerSchema.index({ status: 1 })

const Partner: Model<IPartner> =
  mongoose.models.Partner || mongoose.model<IPartner>('Partner', PartnerSchema)

export default Partner
