'use client'

import { useEffect, useState, useRef } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { createBookingSchema, CreateBookingInput } from '@/lib/validation/booking'
import { Calendar, X, Search, ChevronDown } from 'lucide-react'
import { logger } from '@/lib/utils/logger'
import CustomerForm from '@/components/customers/CustomerForm'
import { CreateCustomerInput } from '@/lib/validation/customer'
import {
  calculateBookingAmounts,
  formatRentalUnits,
  rentalUnitName,
  type RentalTypeValue,
} from '@/lib/utils/bookingPricing'
import { dateOnlyStartISO, dateOnlyEndISO } from '@/lib/utils/bookingDates'

interface BookingFormProps {
  initialData?: Partial<CreateBookingInput>
  onSubmit: (data: CreateBookingInput) => Promise<void>
  onCancel?: () => void
  isLoading?: boolean
  /** When editing: this booking's own dates must not make its car look "taken" */
  bookingId?: string
  /**
   * Pick only dates (no times). Both dates count as rental days: 1 Dec to 3 Dec = 3 days.
   * New bookings use this. Only an old booking that was saved with real times is edited with
   * a time picker (pass false).
   */
  dateOnly?: boolean
}

interface Vehicle {
  _id: string
  plateNumber: string
  brand: string
  model: string
  mileage?: number
}

interface Customer {
  _id: string
  user: {
    name: string
    email: string
  }
}

export default function BookingForm({
  initialData,
  onSubmit,
  onCancel,
  isLoading = false,
  bookingId,
  dateOnly = true,
}: BookingFormProps) {
  const [vehicles, setVehicles] = useState<Vehicle[]>([])
  const [vehiclesLoaded, setVehiclesLoaded] = useState(false)
  const [customers, setCustomers] = useState<Customer[]>([])
  const [customerSearchTerm, setCustomerSearchTerm] = useState('')
  const [calculatedTotal, setCalculatedTotal] = useState(0)
  const [selectedVehicle, setSelectedVehicle] = useState<Vehicle | null>(null)
  const [currentMileage, setCurrentMileage] = useState<number | null>(null)
  const [vehicleSearchTerm, setVehicleSearchTerm] = useState('')
  const [showVehicleDropdown, setShowVehicleDropdown] = useState(false)
  const [showCustomerDropdown, setShowCustomerDropdown] = useState(false)
  const [showCustomerModal, setShowCustomerModal] = useState(false)
  const [isCreatingCustomer, setIsCreatingCustomer] = useState(false)
  const vehicleDropdownRef = useRef<HTMLDivElement>(null)
  const customerDropdownRef = useRef<HTMLDivElement>(null)

  const {
    register,
    handleSubmit,
    watch,
    formState: { errors },
    setValue,
  } = useForm<CreateBookingInput>({
    resolver: zodResolver(createBookingSchema) as any,
    defaultValues: initialData || {
      discounts: 0,
      taxPercent: 5,
      depositAmount: 0,
    },
  })

  // Watch form values for calculations
  const baseRate = watch('baseRate') || 0
  const discounts = watch('discounts') || 0
  const taxPercent = watch('taxPercent') || 0
  const rentalTypeValue = (watch('rentalType') || 'DAILY') as RentalTypeValue
  const startValue = watch('startDateTime')
  const endValue = watch('endDateTime')
  const selectedVehicleId = watch('vehicle')

  // Calculate total whenever rate, rental type, dates, discount or tax change.
  // The base rate is the price per day / week / month; the number of units
  // comes from the dates (same calculation the server uses for the booking and invoice).
  const pricing = calculateBookingAmounts({
    rentalType: rentalTypeValue,
    baseRate,
    discounts,
    taxPercent,
    startDateTime: (startValue as any) || new Date(),
    endDateTime: (endValue as any) || undefined,
  })
  useEffect(() => {
    setCalculatedTotal(pricing.totalAmount)
  }, [pricing.totalAmount])

  // Fetch vehicle details when vehicle is selected
  useEffect(() => {
    if (selectedVehicleId) {
      const vehicle = vehicles.find((v) => v._id === selectedVehicleId)
      if (vehicle) {
        setSelectedVehicle(vehicle)
        setCurrentMileage(vehicle.mileage || null)
      } else {
        // Fetch vehicle details if not in list
        fetch(`/api/vehicles/${selectedVehicleId}`)
          .then((res) => res.json())
          .then((data) => {
            if (data.vehicle) {
              setSelectedVehicle(data.vehicle)
              setCurrentMileage(data.vehicle.mileage || null)
            }
          })
          .catch((err) => logger.error('Error fetching vehicle:', err))
      }
    } else {
      setSelectedVehicle(null)
      setCurrentMileage(null)
    }
  }, [selectedVehicleId, vehicles])

  // Fetch vehicles and customers
  useEffect(() => {
    async function fetchData() {
      try {
        // Fetch customers with a higher limit so all customers show in the dropdown
        const customersRes = await fetch('/api/customers?limit=1000&page=1')
        if (customersRes.ok) {
          const customersData = await customersRes.json()
          setCustomers(customersData.customers || [])
        }
      } catch (error) {
        logger.error('Error fetching data:', error)
      }
    }
    fetchData()
  }, [])

  // Cars offered in the picker: every car that is free for the chosen dates.
  // Re-loaded whenever the start / end date changes.
  useEffect(() => {
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ bookable: 'true', limit: '1000', _t: String(Date.now()) })
        if (startValue) params.set('from', String(startValue))
        if (endValue) params.set('to', String(endValue))
        if (bookingId) params.set('excludeBooking', bookingId)
        const res = await fetch(`/api/vehicles?${params.toString()}`)
        if (res.ok) {
          const data = await res.json()
          setVehicles(data.vehicles || [])
          setVehiclesLoaded(true)
          logger.log(`[BookingForm] ${data.vehicles?.length || 0} cars free for the chosen dates`)
        }
      } catch (error) {
        logger.error('Error fetching vehicles:', error)
      }
    }, 300)
    return () => clearTimeout(timer)
  }, [startValue, endValue, bookingId])

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node
      if (vehicleDropdownRef.current && !vehicleDropdownRef.current.contains(target)) {
        setShowVehicleDropdown(false)
      }
      if (customerDropdownRef.current && !customerDropdownRef.current.contains(target)) {
        setShowCustomerDropdown(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  // Filter vehicles based on search term
  const filteredVehicles = vehicles.filter((vehicle) => {
    const searchLower = vehicleSearchTerm.toLowerCase()
    const plateNumber = vehicle.plateNumber?.toLowerCase() || ''
    const brand = vehicle.brand?.toLowerCase() || ''
    const model = vehicle.model?.toLowerCase() || ''
    return plateNumber.includes(searchLower) || brand.includes(searchLower) || model.includes(searchLower)
  })

  const filteredCustomers = customers.filter((customer) => {
    const searchLower = customerSearchTerm.toLowerCase()
    const name = customer.user.name?.toLowerCase() || ''
    const email = customer.user.email?.toLowerCase() || ''
    return name.includes(searchLower) || email.includes(searchLower)
  })

  const selectedCustomerId = watch('customer')
  const selectedCustomer = customers.find((customer) => customer._id === selectedCustomerId)

  const handleVehicleSelect = (vehicleId: string) => {
    setValue('vehicle', vehicleId)
    setShowVehicleDropdown(false)
    setVehicleSearchTerm('')
  }

  const handleCreateCustomer = async (data: CreateCustomerInput) => {
    setIsCreatingCustomer(true)
    try {
      const response = await fetch('/api/customers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })
      
      if (!response.ok) {
        const error = await response.json()
        throw new Error(error.error || 'Failed to create customer')
      }
      
      const newCustomer = await response.json()
      
      setCustomers((prev) => [...prev, newCustomer.customer])
      setValue('customer', newCustomer.customer._id)
      setShowCustomerModal(false)
    } catch (error: any) {
      alert(error.message || 'Failed to create customer')
    } finally {
      setIsCreatingCustomer(false)
    }
  }

  const onFormSubmit = async (data: CreateBookingInput) => {
    // Include mileage in the submission
    const formData = { ...data } as any
    const mileageInput = document.querySelector<HTMLInputElement>('input[type="number"][min]')
    if (mileageInput && mileageInput.value) {
      formData.mileageAtBooking = parseInt(mileageInput.value)
    }
    await onSubmit(formData)
  }

  return (
    <>
    <form onSubmit={handleSubmit(onFormSubmit)} className="space-y-6">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Vehicle */}
        <div className="relative" ref={vehicleDropdownRef}>
          <label className="block text-sm font-medium text-headingText mb-2">
            Vehicle *
          </label>
          <input type="hidden" {...register('vehicle')} />
          <button
            type="button"
            onClick={() => {
              setShowVehicleDropdown((prev) => !prev)
              setVehicleSearchTerm('')
            }}
            className="w-full px-4 py-2 bg-pageBg border border-borderSoft rounded-lg text-left text-bodyText focus:outline-none focus:ring-2 focus:ring-sidebarActiveBg/20 focus:border-sidebarActiveBg/50 flex items-center justify-between"
          >
            <span className="truncate">
              {selectedVehicle
                ? `${selectedVehicle.plateNumber} - ${selectedVehicle.brand} ${selectedVehicle.model}`
                : 'Select vehicle'}
            </span>
            <ChevronDown className="w-4 h-4 text-bodyText ml-2" />
          </button>
          {showVehicleDropdown && (
            <div className="absolute z-50 w-full mt-1 bg-cardBg border border-borderSoft rounded-lg shadow-lg">
              <div className="p-2 border-b border-borderSoft">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-sidebarMuted" />
                  <input
                    type="text"
                    value={vehicleSearchTerm}
                    autoFocus
                    onChange={(e) => setVehicleSearchTerm(e.target.value)}
                    placeholder="Search plate, brand, or model..."
                    className="w-full pl-10 pr-3 py-2 bg-pageBg border border-borderSoft rounded-lg text-bodyText placeholder-sidebarMuted focus:outline-none focus:ring-2 focus:ring-sidebarActiveBg/20 focus:border-sidebarActiveBg/50"
                  />
                </div>
              </div>
              <div className="max-h-60 overflow-y-auto">
                {filteredVehicles.length === 0 ? (
                  <div className="px-4 py-3 text-sm text-bodyText text-center">
                    {vehicleSearchTerm ? 'No vehicles found' : 'No vehicles available'}
                  </div>
                ) : (
                  filteredVehicles.map((vehicle) => (
                    <button
                      key={vehicle._id}
                      type="button"
                      onClick={() => handleVehicleSelect(vehicle._id)}
                      className={`w-full px-4 py-2 text-left text-sm hover:bg-pageBg transition-colors ${
                        selectedVehicleId === vehicle._id ? 'bg-sidebarActiveBg/10' : ''
                      }`}
                    >
                      <div className="font-medium text-headingText">
                        {vehicle.plateNumber} - {vehicle.brand} {vehicle.model}
                      </div>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}
          {errors.vehicle && (
            <p className="text-danger text-xs mt-1">{errors.vehicle.message}</p>
          )}
          {vehiclesLoaded && selectedVehicleId && !vehicles.some((v) => v._id === selectedVehicleId) && (
            <p className="text-danger text-xs mt-1">
              This car is already booked for the chosen dates. Pick other dates or another car.
            </p>
          )}
        </div>

        {/* Mileage at Booking */}
        {selectedVehicle && (
          <div>
            <label className="block text-sm font-medium text-headingText mb-2">
              Current Mileage (km)
            </label>
            <div className="space-y-2">
              <div className="text-xs text-sidebarMuted">
                Current: {currentMileage !== null ? `${currentMileage.toLocaleString()} km` : 'N/A'}
              </div>
              <input
                type="number"
                step="1"
                min={currentMileage || 0}
                placeholder={currentMileage?.toString() || 'Enter mileage'}
                onChange={(e) => {
                  const value = e.target.value ? parseInt(e.target.value) : null
                  if (value !== null) {
                    setValue('mileageAtBooking' as any, value)
                  }
                }}
                className="w-full px-4 py-2 bg-pageBg border border-borderSoft rounded-lg text-bodyText placeholder-sidebarMuted focus:outline-none focus:ring-2 focus:ring-sidebarActiveBg/20 focus:border-sidebarActiveBg/50"
              />
              <p className="text-xs text-sidebarMuted">
                Update vehicle mileage when creating this booking
              </p>
            </div>
          </div>
        )}

        {/* Customer */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <label className="block text-sm font-medium text-headingText">
              Customer *
            </label>
            <button
              type="button"
              onClick={() => setShowCustomerModal(true)}
              className="text-sm text-sidebarActiveBg hover:underline"
            >
              Create New Customer
            </button>
          </div>
          <div className="relative" ref={customerDropdownRef}>
            <input type="hidden" {...register('customer')} />
            <button
              type="button"
              onClick={() => {
                setShowCustomerDropdown((prev) => !prev)
                setCustomerSearchTerm('')
              }}
              className="w-full px-4 py-2 bg-pageBg border border-borderSoft rounded-lg text-left text-bodyText focus:outline-none focus:ring-2 focus:ring-sidebarActiveBg/20 focus:border-sidebarActiveBg/50 flex items-center justify-between"
            >
              <span className="truncate">
                {selectedCustomer ? `${selectedCustomer.user.name} (${selectedCustomer.user.email})` : 'Select customer'}
              </span>
              <ChevronDown className="w-4 h-4 text-bodyText ml-2" />
            </button>
            {showCustomerDropdown && (
              <div className="absolute z-50 w-full mt-1 bg-cardBg border border-borderSoft rounded-lg shadow-lg">
                <div className="p-2 border-b border-borderSoft">
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-sidebarMuted" />
                    <input
                      type="text"
                      value={customerSearchTerm}
                      autoFocus
                      onChange={(e) => setCustomerSearchTerm(e.target.value)}
                      placeholder="Search name or email..."
                      className="w-full pl-10 pr-3 py-2 bg-pageBg border border-borderSoft rounded-lg text-bodyText placeholder-sidebarMuted focus:outline-none focus:ring-2 focus:ring-sidebarActiveBg/20 focus:border-sidebarActiveBg/50"
                    />
                  </div>
                </div>
                <div className="max-h-60 overflow-y-auto">
                  {filteredCustomers.length === 0 ? (
                    <div className="px-4 py-3 text-sm text-bodyText text-center">No customers found</div>
                  ) : (
                    filteredCustomers.map((customer) => (
                      <button
                        key={customer._id}
                        type="button"
                        onClick={() => {
                          setValue('customer', customer._id)
                          setShowCustomerDropdown(false)
                          setCustomerSearchTerm('')
                        }}
                        className={`w-full px-4 py-2 text-left text-sm hover:bg-pageBg transition-colors ${
                          selectedCustomerId === customer._id ? 'bg-sidebarActiveBg/10' : ''
                        }`}
                      >
                        <div className="font-medium text-headingText">
                          {customer.user.name}
                        </div>
                        <div className="text-xs text-sidebarMuted">{customer.user.email}</div>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
          {errors.customer && (
            <p className="text-danger text-xs mt-1">{errors.customer.message}</p>
          )}
        </div>

        {/* Rental Type */}
        <div>
          <label className="block text-sm font-medium text-headingText mb-2">
            Rental Type *
          </label>
          <select
            {...register('rentalType')}
            className="w-full px-4 py-2 bg-pageBg border border-borderSoft rounded-lg text-bodyText focus:outline-none focus:ring-2 focus:ring-sidebarActiveBg/20 focus:border-sidebarActiveBg/50"
          >
            <option value="DAILY">Daily</option>
            <option value="WEEKLY">Weekly</option>
            <option value="MONTHLY">Monthly</option>
          </select>
          {errors.rentalType && (
            <p className="text-danger text-xs mt-1">{errors.rentalType.message}</p>
          )}
        </div>

        {/* Start Date (or Date & Time for an old booking that has real times) */}
        <div>
          <label className="block text-sm font-medium text-headingText mb-2">
            {dateOnly ? 'Start Date *' : 'Start Date & Time *'}
          </label>
          <input
            type={dateOnly ? 'date' : 'datetime-local'}
            {...register('startDateTime', {
              setValueAs: (value) => {
                if (!value) return value
                // Date only: saved at a fixed midday time so the date never shifts.
                // Date & time: send the exact moment (with its time zone), so saving can never shift the time.
                return dateOnly ? dateOnlyStartISO(value) : new Date(value).toISOString()
              },
            })}
            className="w-full px-4 py-2 bg-pageBg border border-borderSoft rounded-lg text-bodyText focus:outline-none focus:ring-2 focus:ring-sidebarActiveBg/20 focus:border-sidebarActiveBg/50"
          />
          {errors.startDateTime && (
            <p className="text-danger text-xs mt-1">{errors.startDateTime.message}</p>
          )}
        </div>

        {/* End Date (or Date & Time for an old booking that has real times) */}
        <div>
          <label className="block text-sm font-medium text-headingText mb-2">
            {dateOnly ? 'End Date' : 'End Date & Time'}
          </label>
          <input
            type={dateOnly ? 'date' : 'datetime-local'}
            {...register('endDateTime', {
              setValueAs: (value) => {
                if (!value) return value
                return dateOnly ? dateOnlyEndISO(value) : new Date(value).toISOString()
              },
            })}
            className="w-full px-4 py-2 bg-pageBg border border-borderSoft rounded-lg text-bodyText focus:outline-none focus:ring-2 focus:ring-sidebarActiveBg/20 focus:border-sidebarActiveBg/50"
          />
          {errors.endDateTime && (
            <p className="text-danger text-xs mt-1">{errors.endDateTime.message}</p>
          )}
          <p className="text-xs text-sidebarMuted mt-1">
            {dateOnly
              ? 'The rental period includes both the start and end date. Leave blank if the return date is not yet known.'
              : 'Leave empty for open bookings'}
          </p>
        </div>

        {/* Pickup Branch */}
        <div>
          <label className="block text-sm font-medium text-headingText mb-2">
            Pickup Branch *
          </label>
          <input
            type="text"
            {...register('pickupBranch')}
            placeholder="Enter pickup branch"
            className="w-full px-4 py-2 bg-pageBg border border-borderSoft rounded-lg text-bodyText placeholder-sidebarMuted focus:outline-none focus:ring-2 focus:ring-sidebarActiveBg/20 focus:border-sidebarActiveBg/50"
          />
          {errors.pickupBranch && (
            <p className="text-danger text-xs mt-1">{errors.pickupBranch.message}</p>
          )}
        </div>

        {/* Dropoff Branch */}
        <div>
          <label className="block text-sm font-medium text-headingText mb-2">
            Dropoff Branch *
          </label>
          <input
            type="text"
            {...register('dropoffBranch')}
            placeholder="Enter dropoff branch"
            className="w-full px-4 py-2 bg-pageBg border border-borderSoft rounded-lg text-bodyText placeholder-sidebarMuted focus:outline-none focus:ring-2 focus:ring-sidebarActiveBg/20 focus:border-sidebarActiveBg/50"
          />
          {errors.dropoffBranch && (
            <p className="text-danger text-xs mt-1">{errors.dropoffBranch.message}</p>
          )}
        </div>

        {/* Base Rate */}
        <div>
          <label className="block text-sm font-medium text-headingText mb-2">
            Rate per {rentalUnitName(rentalTypeValue)} (AED) *
          </label>
          <input
            type="number"
            step="0.01"
            {...register('baseRate', { valueAsNumber: true })}
            placeholder="0.00"
            className="w-full px-4 py-2 bg-pageBg border border-borderSoft rounded-lg text-bodyText placeholder-sidebarMuted focus:outline-none focus:ring-2 focus:ring-sidebarActiveBg/20 focus:border-sidebarActiveBg/50"
          />
          {errors.baseRate && (
            <p className="text-danger text-xs mt-1">{errors.baseRate.message}</p>
          )}
        </div>

        {/* Discounts */}
        <div>
          <label className="block text-sm font-medium text-headingText mb-2">
            Discounts (AED)
          </label>
          <input
            type="number"
            step="0.01"
            {...register('discounts', { valueAsNumber: true })}
            placeholder="0.00"
            className="w-full px-4 py-2 bg-pageBg border border-borderSoft rounded-lg text-bodyText placeholder-sidebarMuted focus:outline-none focus:ring-2 focus:ring-sidebarActiveBg/20 focus:border-sidebarActiveBg/50"
          />
          {errors.discounts && (
            <p className="text-danger text-xs mt-1">{errors.discounts.message}</p>
          )}
        </div>

        {/* Tax Percent */}
        <div>
          <label className="block text-sm font-medium text-headingText mb-2">
            Tax Percent (%)
          </label>
          <input
            type="number"
            step="0.01"
            {...register('taxPercent', { valueAsNumber: true })}
            placeholder="5"
            className="w-full px-4 py-2 bg-pageBg border border-borderSoft rounded-lg text-bodyText placeholder-sidebarMuted focus:outline-none focus:ring-2 focus:ring-sidebarActiveBg/20 focus:border-sidebarActiveBg/50"
          />
          {errors.taxPercent && (
            <p className="text-danger text-xs mt-1">{errors.taxPercent.message}</p>
          )}
        </div>

        {/* Deposit Amount */}
        <div>
          <label className="block text-sm font-medium text-headingText mb-2">
            Deposit Amount (AED) *
          </label>
          <input
            type="number"
            step="0.01"
            {...register('depositAmount', { valueAsNumber: true })}
            placeholder="0.00"
            className="w-full px-4 py-2 bg-pageBg border border-borderSoft rounded-lg text-bodyText placeholder-sidebarMuted focus:outline-none focus:ring-2 focus:ring-sidebarActiveBg/20 focus:border-sidebarActiveBg/50"
          />
          {errors.depositAmount && (
            <p className="text-danger text-xs mt-1">{errors.depositAmount.message}</p>
          )}
        </div>
      </div>

      {/* Total Amount Display */}
      <div className="bg-sidebarActiveBg/10 border border-sidebarActiveBg/20 rounded-lg p-4">
        <div className="flex items-center justify-between">
          <span className="text-sm font-medium text-headingText">Total Amount:</span>
          <span className="text-2xl font-bold text-sidebarActiveBg">
            AED {calculatedTotal.toFixed(2)}
          </span>
        </div>
        <div className="text-xs text-bodyText mt-1">
          {formatRentalUnits(rentalTypeValue, pricing.units)} × AED {(baseRate || 0).toFixed(2)} = AED{' '}
          {pricing.rentalAmount.toFixed(2)}
          {discounts > 0 ? `, minus discount AED ${Number(discounts).toFixed(2)}` : ''}
          {taxPercent > 0 ? `, plus ${taxPercent}% tax` : ''}
        </div>
      </div>

      {/* Notes */}
      <div>
        <label className="block text-sm font-medium text-headingText mb-2">
          Notes
        </label>
        <textarea
          {...register('notes')}
          rows={4}
          placeholder="Additional notes..."
          className="w-full px-4 py-2 bg-pageBg border border-borderSoft rounded-lg text-bodyText placeholder-sidebarMuted focus:outline-none focus:ring-2 focus:ring-sidebarActiveBg/20 focus:border-sidebarActiveBg/50 resize-none"
        />
        {errors.notes && (
          <p className="text-danger text-xs mt-1">{errors.notes.message}</p>
        )}
      </div>

      {/* Form Actions */}
      <div className="flex items-center justify-end gap-4 pt-4 border-t border-borderSoft">
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="px-6 py-2 bg-pageBg border border-borderSoft rounded-lg text-bodyText font-medium hover:bg-borderSoft transition-colors"
          >
            Cancel
          </button>
        )}
        <button
          type="submit"
          disabled={isLoading}
          className="px-6 py-2 bg-sidebarActiveBg text-white rounded-lg font-medium hover:bg-sidebarActiveBg/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {isLoading ? 'Saving...' : 'Save Booking'}
        </button>
      </div>
    </form>

    {showCustomerModal && (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 overflow-y-auto p-4 backdrop-blur-sm">
        <div className="bg-cardBg p-6 rounded-lg w-full max-w-4xl m-4 border border-borderSoft shadow-xl max-h-[90vh] overflow-y-auto">
          <div className="flex justify-between items-center mb-6">
            <div>
              <h2 className="text-xl font-bold text-headingText">Create New Customer</h2>
              <p className="text-sm text-bodyText mt-1">Add a new customer to the system</p>
            </div>
            <button 
              onClick={() => setShowCustomerModal(false)}
              className="p-2 hover:bg-pageBg rounded-lg transition-colors text-bodyText"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          <CustomerForm 
            onSubmit={handleCreateCustomer} 
            onCancel={() => setShowCustomerModal(false)}
            isLoading={isCreatingCustomer}
          />
        </div>
      </div>
    )}
    </>
  )
}

