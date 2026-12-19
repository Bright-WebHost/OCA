'use client'

import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { deliveryCharge, type DeliveryRules } from '@/lib/ordering'
import { calcTotals } from '@/lib/utils'
import { isBoss } from '@/lib/dashboard/access'
import type { DCategory, DCustomer, DMenuItem, DOrder, DProgram, DSession, DTable } from '@/lib/dashboard/types'
import { esc, Img, ist, Loading, openPrintWindow, phoneShort, printHtml, printReceipt, rs, todayIST, useDash, useLoad, usePoll } from '../kit'
import { isNetworkTrouble, usePosQueue } from '../posQueue'

interface AggSale { id: string; platform: string; amount_paise: number; sale_date: string; note: string | null; created_by_name: string | null; created_at: string }

const PER_CAT = 8
type OType = 'pickup' | 'delivery' | 'dine-in'
interface CustomerLookup {
  hits: (DCustomer & {expired?:boolean})[]
  program?: DProgram | null
  dailyRemaining?: number | null
}
interface PosData { rules: DeliveryRules; items: DMenuItem[]; categories: DCategory[]; program: DProgram | null; popularIds: string[] }

export default function POS() {
  const { api, toast, handoff, staff, settings, branch, go, slug } = useDash()
  const { data, error, reload } = useLoad(() => api.get<PosData>('pos'), [api])
  const tabs = useLoad(() => api.get<{ tables: DTable[]; sessions: DSession[]; orders: DOrder[] }>('tables'), [api])
  usePoll(tabs.reload, 30000) // also refreshed at once after any order change

  const tables = useMemo(() => {
    return [...(tabs.data?.tables ?? [])].sort((a, b) => a.table_number - b.table_number)
  }, [tabs.data])
  const occupiedIds = useMemo(() => {
    return new Set((tabs.data?.sessions ?? []).map((s) => s.table_id))
  }, [tabs.data])

  const init = useRef(handoff.current)
  useEffect(() => { handoff.current = null }, [handoff])
  const [cat, setCat] = useState('All')
  const [q, setQ] = useState('')
  const [cart, setCart] = useState<Record<string, number>>({})
  const [type, setType] = useState<OType>((init.current?.orderType as OType) ?? 'pickup')
  const [phone, setPhone] = useState(String(init.current?.phone ?? ''))
  const [name, setName] = useState(String(init.current?.name ?? ''))
  const [address, setAddress] = useState('')
  const [pincode, setPincode] = useState('')
  const [table, setTable] = useState(init.current?.table ? String(init.current.table) : '')
  const [typeahead, setTypeahead] = useState(false)
  const [redeemOn, setRedeemOn] = useState(false)
  const [redeemPts, setRedeemPts] = useState(0)
  const [discOn, setDiscOn] = useState(false)
  const [disc, setDisc] = useState('')
  const [discountPasscode, setDiscountPasscode] = useState('')
  const [pay, setPay] = useState<'' | 'cash' | 'upi'>(init.current?.orderType === 'dine-in' ? '' : 'cash')
  const [cartOpen, setCartOpen] = useState(false)
  const [sending, setSending] = useState(false)
  const submitting = useRef(false)
  const [bad, setBad] = useState('')
  const queue = usePosQueue(slug, api, (orderNumber) => {
    toast(`Queued order #${orderNumber} sent to the kitchen`)
    window.dispatchEvent(new Event('fk-orders-changed'))
  })

  const items = useMemo(() => data?.items.filter((i) => i.is_active || cart[i.id]) ?? [], [data, cart])
  const all = data?.items ?? []
  const cats = useMemo(() => (data?.categories ?? []).filter((c) => all.some((i) => i.category_id === c.id)), [data, all])
  const byId = useMemo(() => new Map(all.map((i) => [i.id, i])), [all])
  const lines = Object.entries(cart).filter(([id]) => byId.has(id)).map(([id, n]) => ({ item: byId.get(id)!, qty: n }))
  const totals = calcTotals(lines.map((l) => ({ pricePaise: l.item.price_paise, quantity: l.qty })))
  const count = lines.reduce((s, l) => s + l.qty, 0)

  const digits = phone.replace(/\D/g, '')
  // Saved contacts are looked up on the server as the number is typed (3+ digits), so this stays fast with any number of contacts.
  const [lookup, setLookup] = useState<(CustomerLookup & {number:string; failed?:boolean}) | null>(null)
  const [retry, setRetry] = useState(0)
  const validPhone = /^(91)?\d{10}$/.test(digits)
  const lookupFor = digits.length >= 3 && (digits.length < 10 || validPhone) ? digits.slice(-10) : ''
  useEffect(() => {
    setLookup(null)
    if (!lookupFor) return
    let live = true
    const t = setTimeout(() => {
      api.get<CustomerLookup>('pos', { lookup: lookupFor })
        .then(r => { if (live) setLookup({...r,number:lookupFor}) })
        .catch(() => { if (live) setLookup({hits:[],number:lookupFor,failed:true}) })
    }, 200)
    return () => { live = false; clearTimeout(t) }
  }, [api, lookupFor, retry])
  const result = lookup?.number === lookupFor ? lookup : null
  const match = validPhone ? result?.hits[0] : undefined
  const hits = typeahead ? result?.hits.slice(0, 6) ?? [] : []
  const program = result?.program === undefined ? data?.program : result.program
  const balance = match?.points_balance ?? 0
  const discountPct = discOn && isBoss(staff.role) ? Math.min(100, Math.max(0, Number(disc) || 0)) : 0
  const discountPaise = Math.round(totals.totalPaise * discountPct / 100)
  const orderCap = program ? Math.floor((totals.totalPaise - discountPaise) * program.max_redeem_pct_per_order / 100) : 0
  const allowedPaise = Math.min(orderCap, result?.dailyRemaining ?? orderCap)
  const maxPts = program && program.redemption_paise_per_point > 0
    ? Math.max(0, Math.min(balance, Math.floor(allowedPaise / program.redemption_paise_per_point))) : 0
  const pts = redeemOn ? Math.min(redeemPts, maxPts) : 0
  const loyaltyPaise = program ? pts * program.redemption_paise_per_point : 0
  const fee = type === 'delivery' && data && lines.length ? deliveryCharge(totals.totalPaise / 100, data.rules) * 100 : 0
  const finalTotal = totals.totalPaise - discountPaise - loyaltyPaise + fee

  // Match oca_rewards, including its floor to whole points on the final paid amount.
  const earned = program && count && finalTotal >= program.min_spend_to_earn_paise
    ? program.type === 'visit' ? program.earn_rate_per_visit
      : Math.floor(finalTotal * Math.round(program.earn_rate_per_rupee * 100) / 10000)
    : 0
  const changePhone = (value:string) => {
    setPhone(value)
    setRedeemOn(false)
    setRedeemPts(0)
  }

  if (!data) return <Loading error={error} onRetry={reload} />

  const add = (i: DMenuItem) => {
    if (!i.is_active) { toast(`${i.name} is marked sold out`); return }
    setCart((c) => ({ ...c, [i.id]: Math.min(50, (c[i.id] ?? 0) + 1) }))
  }
  const dec = (id: string) => setCart((c) => { const n = (c[id] ?? 0) - 1; const x = { ...c }; if (n <= 0) delete x[id]; else x[id] = n; return x })
  const clear = () => { setCart({}); setRedeemOn(false); setRedeemPts(0); setDiscOn(false); setDisc(''); setDiscountPasscode('') }

  const openTab = (() => {
    if (type !== 'dine-in' || !table.trim() || !tabs.data) return null
    const t = tabs.data.tables.find((x) => String(x.table_number) === table.trim())
    const s = t && tabs.data.sessions.find((x) => x.table_id === t.id)
    if (!s) return null
    const rounds = tabs.data.orders.filter((o) => o.table_session_id === s.id && o.status !== 'cancelled')
    return { t, already: rounds.reduce((x, o) => x + o.total_paise, 0), round: rounds.length + 1 }
  })()

  const submit = async () => {
    if (submitting.current || !lines.length) return
    setBad('')
    if (phone.trim() && !validPhone) { setBad('phone'); toast('Enter a full 10-digit number, or leave it empty'); return }
    if (type !== 'dine-in' && !pay) { setBad('pay'); toast('Choose Cash or UPI first: payment is taken before the order is placed'); return }
    if (type === 'delivery' && !address.trim()) { setBad('address'); toast('Delivery needs an address'); return }
    if (type === 'dine-in') {
      if (!table.trim()) { setBad('table'); toast('Dine-in needs a table number'); return }
    }
    if (discountPct > 0 && !discountPasscode) { setBad('discount'); toast('Enter the staff discount passcode'); return }
    submitting.current = true
    setSending(true)
    const printWindow = settings.auto_print === 'true' ? openPrintWindow() : null
    const payload = {
      phone: digits.slice(-10), name, orderType: type, paymentMethod: pay || undefined, address, pincode, tableNumber: type === 'dine-in' ? Number(table) : null,
      lines: lines.map((l) => ({ itemId: l.item.id, quantity: l.qty })),
      expectedTotalPaise: finalTotal, redeemPoints: pts, discountPct: discountPct || undefined, discountPasscode: discountPct ? discountPasscode : undefined,
    }
    const key = crypto.randomUUID()
    const resetForm = () => {
      clear()
      setPay(type === 'dine-in' ? '' : 'cash')
      setCartOpen(false)
      setPhone('')
      setName('')
      setAddress('')
      setPincode('')
      setTable('')
    }
    try {
      const r = await api.post<{ orderId: string; orderNumber: number | string; totalPaise: number }>(
        'pos',
        'create',
        { ...payload, idempotencyKey: key },
        { timeoutMs: 20000 },
      )
      toast(`#${r.orderNumber} sent to the kitchen`)
      resetForm()
      window.dispatchEvent(new Event('fk-orders-changed'))
      go('orders')
      if (settings.auto_print === 'true') {
        if (!printWindow) toast('Order placed. Allow pop-ups to print the bill.')
        else void (async () => {
          try {
            const { orders } = await api.get<{ orders: DOrder[] }>('orders', { orderId: r.orderId })
            const o = orders.find((x) => x.id === r.orderId)
            if (!o || !printReceipt(o, branch, settings, printWindow)) throw new Error('Bill unavailable')
            void api.post('orders', 'printed', { orderId: o.id }).catch(() => undefined)
          } catch {
            printWindow.close()
            toast(`Order #${r.orderNumber} placed. Use Print on the order to print the bill.`)
          }
        })()
      }
    } catch (e) {
      if (isNetworkTrouble(e) && printWindow) {
        const rows = lines.map((l) => `<tr><td>${esc(l.item.name)}</td><td style="text-align:center">${l.qty}</td><td style="text-align:right">${rs(l.item.price_paise * l.qty)}</td></tr>`).join('')
        printHtml('Offline slip', `<div style="font-family:system-ui,sans-serif;width:280px;margin:0 auto;font-size:13px"><h2 style="text-align:center;margin:4px 0">${esc(branch.name)}</h2>
          <p style="text-align:center;margin:2px 0"><b>OFFLINE SLIP</b><br>Bill number is given when the order is sent</p><p style="margin:6px 0">${ist(new Date().toISOString())} · ${type === 'pickup' ? 'Takeaway' : type === 'delivery' ? 'Delivery' : `Table ${esc(table)}`} · ${pay === 'upi' ? 'UPI' : pay === 'cash' ? 'Cash' : 'Pay later'}</p>
          <table style="width:100%;border-collapse:collapse">${rows}</table><hr><p style="text-align:right;margin:4px 0"><b>Total ${rs(finalTotal)}</b> (incl. GST)</p></div>`, printWindow)
      } else {
        printWindow?.close()
      }
      if (isNetworkTrouble(e)) {
        queue.enqueue({
          key,
          payload,
          label: `${type === 'pickup' ? 'Takeaway' : type === 'delivery' ? 'Delivery' : `Table ${table}`} · ${rs(finalTotal)}`,
          createdAt: Date.now(),
        })
        resetForm()
        toast('No connection: the order is saved on this device and will be sent automatically. The kitchen does not have it yet.')
        return
      }
      if (e instanceof Error && e.message === 'Wrong discount passcode') setBad('discount')
      toast(e instanceof Error ? e.message : 'Could not create the order')
    } finally {
      submitting.current = false
      setSending(false)
    }
  }

  const tile = (i: DMenuItem) => {
    const thr = i.low_stock_threshold ?? Number(settings.low_stock_threshold)
    const warn = i.track_stock ? (i.stock_qty <= 0 ? 'out' : i.stock_qty <= thr ? 'low' : '') : ''
    return <PosTile key={i.id} item={i} qty={cart[i.id] ?? 0} warn={warn} onAdd={add} />
  }

  const query = q.trim().toLowerCase()
  const catName = (id: string) => data.categories.find((c) => c.id === id)?.name ?? ''
  let body: React.ReactNode
  if (query) {
    const found = items.filter((i) => i.name.toLowerCase().includes(query) || catName(i.category_id).toLowerCase().includes(query))
    body = found.length ? <div className="csec"><h4>{found.length} result{found.length > 1 ? 's' : ''}</h4><div className="pgrid">{found.slice(0, 60).map(tile)}</div></div> : <div className="none">Nothing matched that</div>
  } else if (cat === 'All') {
    const popular = data.popularIds.map((id) => byId.get(id)).filter((i): i is DMenuItem => !!i && i.is_active)
    body = <>
      {popular.length > 0 && <div className="csec popular"><h4>⭐ Popular · fastest to tap for a walk-in</h4><div className="pgrid">{popular.map(tile)}</div></div>}
      {cats.map((c) => {
        const rows = items.filter((i) => i.category_id === c.id)
        return rows.length ? <div className="csec" key={c.id}><h4>{c.name}{rows.length > PER_CAT && <button onClick={() => setCat(c.id)}>All {rows.length} →</button>}</h4><div className="pgrid">{rows.slice(0, PER_CAT).map(tile)}</div></div> : null
      })}
    </>
  } else {
    const rows = items.filter((i) => i.category_id === cat)
    body = <div className="csec"><h4>{catName(cat)} · {rows.length} items<button onClick={() => setCat('All')}>← All categories</button></h4><div className="pgrid">{rows.map(tile)}</div></div>
  }

  return (
    <>
    <div className="pos">
      <div className="catrail">
        <button aria-pressed={cat === 'All'} onClick={() => { setCat('All'); setQ('') }}><span className="cn">All dishes</span><span className="ct">{items.length}</span></button>
        {cats.map((c) => <button key={c.id} aria-pressed={cat === c.id} onClick={() => { setCat(c.id); setQ('') }}><span className="cn">{c.name}</span><span className="ct">{items.filter((i) => i.category_id === c.id).length}</span></button>)}
      </div>

      <div className="panel">
        <div className="psearch">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
          <input placeholder="Search dish or category…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        {body}
      </div>

      {cartOpen && <div className="navbackdrop" style={{ zIndex: 65 }} onClick={() => setCartOpen(false)} />}
      <div className="posside">
      {queue.list.length > 0 && (
        <div className="qbanner" role="status">
          <b>Waiting to send ({queue.list.length}) — not in the kitchen yet</b>
          {queue.list.map((q) => (
            <div key={q.key}>
              <span>{q.label}{q.error ? ` · ${q.error}` : ''}</span>
              <button type="button" onClick={() => queue.discard(q.key)}>Discard</button>
            </div>
          ))}
          <button type="button" className="qgo" onClick={() => void queue.flush()}>Send now</button>
        </div>
      )}
      <div className={`cartbox ${cartOpen ? 'open' : ''} ${count ? 'hasitems' : ''}`}>
        <div className="ch" onClick={(e) => { if ((e.target as HTMLElement).tagName !== 'BUTTON') setCartOpen((o) => !o) }}>
          <span>🛒 Current order{count ? ` · ${count} · ${rs(finalTotal)}` : ''}</span>
          <span className="mobindicator">{cartOpen ? '▼ Minimize' : '▲ View order'}</span>
          {count > 0 && <button onClick={clear}>Clear</button>}
        </div>
        <div style={{ padding: '14px 16px 16px', borderBottom: '1px solid var(--line)' }}>
          {/* Phones hide Dine-in (tables are run from the Tables page); it stays when a table round was started there. */}
          <div className={`seg3 ${type === 'dine-in' ? '' : 'nodine-phone'}`}>
            <button aria-pressed={type === 'pickup'} onClick={() => { setType('pickup'); if (!pay) setPay('cash') }}><span>🏪</span>Takeaway</button>
            <button aria-pressed={type === 'delivery'} onClick={() => { setType('delivery'); if (!pay) setPay('cash') }}><span>🛵</span>Delivery</button>
            <button className="dinebtn" aria-pressed={type === 'dine-in'} onClick={() => { setType('dine-in'); setPay('') }}><span>🍽️</span>Dine-in</button>
          </div>
          {openTab && <div className="tabbanner"><b>Table {openTab.t?.table_number} · Round {openTab.round}</b>
            <span>Already on tab: {rs(openTab.already)}{count ? ` + this round ${rs(finalTotal)} = new total ${rs(openTab.already + finalTotal)}` : ''}</span></div>}
        </div>
        <div className="clines">
          {lines.length ? lines.map((l) => (
            <div className="cline" key={l.item.id}>
              <div className="nm">{l.item.name}<small>{rs(l.item.price_paise)} each</small></div>
              <div className="stp"><button onClick={() => dec(l.item.id)}>−</button><b>{l.qty}</b><button onClick={() => add(l.item)}>+</button></div>
            </div>
          )) : <div className="cartempty">Tap a dish to start the order</div>}
        </div>
        <div className="cfoot">
          <div className="pphwrap">
            <input className={`f2 ${bad === 'phone' ? 'ferr' : ''}`} placeholder="WhatsApp number (optional)" inputMode="numeric" value={phone} autoComplete="off"
              onChange={(e) => { changePhone(e.target.value); setTypeahead(true) }} onBlur={() => setTimeout(() => setTypeahead(false), 150)} />
            {hits.length > 0 && <div className="postype">{hits.map((c) => (
              <button key={c.id} onMouseDown={(e) => e.preventDefault()} onClick={() => { changePhone(c.phone.slice(-10)); setName(c.name ?? ''); setTypeahead(false) }}>
                <span><b style={{ fontSize: 12.5 }}>{c.name || '—'}</b><br /><small style={{ color: 'var(--muted)' }}>{phoneShort(c.phone)}</small></span>
                <small style={{ textAlign: 'right', color: 'var(--muted)' }}>{c.total_orders} orders{c.points_balance ? <><br /><b style={{ color: '#b8860b' }}>{c.points_balance} pts</b></> : null}</small>
              </button>
            ))}</div>}
          </div>
          <input className="f2" placeholder="Customer name" value={name} onChange={(e) => setName(e.target.value)} />
          {type === 'delivery' && <>
            <input className={`f2 ${bad === 'address' ? 'ferr' : ''}`} placeholder="Delivery address *" value={address} onChange={(e) => setAddress(e.target.value)} />
            <input className="f2" placeholder="Pincode" inputMode="numeric" maxLength={6} value={pincode} onChange={(e) => setPincode(e.target.value.replace(/\D/g, ''))} />
          </>}
          {type === 'dine-in' && (
            <select
              className={`f2 ${bad === 'table' ? 'ferr' : ''}`}
              value={table}
              onChange={(e) => {
                setTable(e.target.value)
                if (bad === 'table') setBad('')
              }}
            >
              <option value="">Select table *</option>
              {tabs.loading && !tables.length && <option value="" disabled>Loading tables…</option>}
              {!tabs.loading && !tables.length && <option value="" disabled>No tables configured</option>}
              {tables.map((t) => {
                const isOccupied = occupiedIds.has(t.id)
                return (
                  <option key={t.id} value={t.table_number}>
                    Table {t.table_number}{isOccupied ? ' (Open tab — add round)' : ''}
                  </option>
                )
              })}
            </select>
          )}
          <section className="posloy" aria-label="Loyalty points">
            <div className="plh">
              <b>Loyalty points</b>
              {program && validPhone && result && !result.failed &&
                <strong>{balance} pts &middot; {rs(balance * program.redemption_paise_per_point)}</strong>}
            </div>
            <div className="rewardInfo" aria-live="polite">
              {result?.failed ? <>Couldn&apos;t check points. <button type="button" onClick={() => setRetry(n=>n+1)}>Retry</button></>
                : validPhone && !result ? 'Checking points...'
                : !program ? <>Rewards are inactive. {isBoss(staff.role) && <button type="button" onClick={() => go('loyalty')}>Set up loyalty</button>}</>
                : !validPhone ? 'Enter a 10-digit mobile number to earn or redeem points.'
                : <>
                    {match ? <div>{match.name || 'Customer'} &middot; {match.total_orders} orders{match.tier && ' / '+match.tier}{match.expired && ' / Points expired'}</div> : <div>New customer</div>}
                    {count === 0 ? 'Add items to see rewards.' : finalTotal < program.min_spend_to_earn_paise
                      ? <>Add {rs(program.min_spend_to_earn_paise-finalTotal)} to earn points.</>
                      : <>Earn <b>{earned} pts</b> on completion.</>}
                    {balance > 0 && count > 0 && !maxPts && <div>{result?.dailyRemaining != null && result.dailyRemaining < program.redemption_paise_per_point ? 'Daily redemption limit reached.' : 'This bill is too small to redeem points.'}</div>}
                  </>}
            </div>
            {program && <div className="plh rewardToggle">
              <label><input type="checkbox" disabled={!maxPts} checked={redeemOn && maxPts>0}
                onChange={e => { setRedeemOn(e.target.checked); setRedeemPts(e.target.checked ? maxPts : 0) }} /> Redeem points</label>
              <span>{pts ? <>{pts} pts &middot; &minus;{rs(loyaltyPaise)}</> : maxPts ? 'Up to '+maxPts+' pts' : '0 available'}</span>
            </div>}
            {redeemOn && maxPts > 0 && <input type="range" aria-label="Points to redeem" min={1} max={maxPts} value={pts} onChange={e=>setRedeemPts(Number(e.target.value))}/>}
          </section>
          {isBoss(staff.role) && <div className="posdisc">
            <div className="plh" style={{ cursor: 'pointer' }} onClick={() => { setDiscOn((d) => !d); setDiscountPasscode(''); setBad('') }}><b>💸 Staff discount</b><span>{discOn ? 'remove' : 'add'}</span></div>
            {discOn && <div style={{ marginTop: 8 }}>
              <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
                {[5, 10, 20].map((pct) => <button key={pct} className={`btn ${Number(disc) === pct ? 'on' : 'ghost'}`} onClick={() => setDisc(String(pct))}>{pct}%</button>)}
                <button className={`btn ${disc && ![5, 10, 20].includes(Number(disc)) ? 'on' : 'ghost'}`} onClick={() => setDisc('0')}>Custom</button>
              </div>
              {disc && ![5, 10, 20].includes(Number(disc)) && <input className="f2" type="number" min={0} max={100} placeholder="Custom percentage" value={disc} onChange={(e) => setDisc(e.target.value)} style={{ margin: 0 }} />}
              <input className={`f2 ${bad === 'discount' ? 'ferr' : ''}`} type="password" inputMode="numeric" maxLength={6} autoComplete="off" aria-label="Staff discount passcode" aria-invalid={bad === 'discount'} placeholder="Discount passcode" value={discountPasscode} onChange={(e) => { setDiscountPasscode(e.target.value.replace(/\D/g, '')); if (bad === 'discount') setBad('') }} style={{ marginTop: 8, marginBottom: 0 }} />
            </div>}
          </div>}
          <div className={`paybox ${bad === 'pay' ? 'ferr' : ''}`}>
            <div className="plh"><b>{type === 'dine-in' ? 'Payment received (optional)' : 'Payment received *'}</b><span>{pay ? (pay === 'upi' ? 'UPI' : 'Cash') : type === 'dine-in' ? 'pay at table close' : 'choose one'}</span></div>
            <div className="payseg">
              <button type="button" aria-pressed={pay === 'cash'} onClick={() => { setPay(type === 'dine-in' && pay === 'cash' ? '' : 'cash'); if (bad === 'pay') setBad('') }}>💵 Cash</button>
              <button type="button" aria-pressed={pay === 'upi'} onClick={() => { setPay(type === 'dine-in' && pay === 'upi' ? '' : 'upi'); if (bad === 'pay') setBad('') }}>📱 UPI</button>
            </div>
          </div>
          <div className="li" style={{ marginBottom: 2 }}><span>Items</span><span>{rs(totals.totalPaise)}</span></div>
          {fee > 0 && <div className="li"><span>Delivery</span><span>{rs(fee)}</span></div>}
          {discountPaise > 0 && <div className="li"><span>Staff discount</span><span>-{rs(discountPaise)}</span></div>}
          {loyaltyPaise > 0 && <div className="li"><span>Points redeemed</span><span>-{rs(loyaltyPaise)}</span></div>}
          <div className="ctot"><span>Total</span><span>{rs(finalTotal)}</span></div>
          <button className="cta" disabled={!lines.length || sending} onClick={() => void submit()}>{sending ? 'Sending…' : type === 'dine-in' ? 'Send to kitchen 🚀' : 'Place order 🚀'}</button>
        </div>
      </div>
      <AggregatorBox />
      </div>
    </div>
    </>
  )
}

function AggregatorBox() {
  const { api, toast } = useDash()
  const day = todayIST()
  const { data, reload } = useLoad(() => api.get<{ sales: AggSale[] }>('aggregators', { from: day, to: day }), [api, day])
  const [platform, setPlatform] = useState<'' | 'zomato' | 'swiggy'>('')
  const [amount, setAmount] = useState('')
  const [saving, setSaving] = useState(false)
  const [open, setOpen] = useState(false)
  const sales = data?.sales ?? []
  const sum = (p: string) => sales.filter((x) => x.platform === p).reduce((t, x) => t + x.amount_paise, 0)
  const cnt = (p: string) => sales.filter((x) => x.platform === p).length

  const add = async () => {
    const rupees = Number(amount)
    if (!platform) { toast('Pick Zomato or Swiggy'); return }
    if (!Number.isFinite(rupees) || rupees < 1) { toast('Enter the amount collected'); return }
    setSaving(true)
    try {
      await api.post('aggregators', 'add', { platform, amount: rupees, date: day })
      toast(`${platform === 'zomato' ? 'Zomato' : 'Swiggy'} ${rs(Math.round(rupees * 100))} added`)
      setAmount('')
      await reload()
    } catch (e) { toast(e instanceof Error ? e.message : 'Could not save') } finally { setSaving(false) }
  }
  const remove = async (x: AggSale) => {
    if (!window.confirm(`Remove ${x.platform === 'zomato' ? 'Zomato' : 'Swiggy'} ${rs(x.amount_paise)}?`)) return
    try { await api.post('aggregators', 'remove', { id: x.id }); await reload() } catch (e) { toast(e instanceof Error ? e.message : 'Could not remove') }
  }

  return (
    <div className="aggbox">
      <div className="aggh">
        <b>🛵 Zomato / Swiggy</b>
        <span>Z <b>{rs(sum('zomato'))}</b> ({cnt('zomato')}) · S <b>{rs(sum('swiggy'))}</b> ({cnt('swiggy')})</span>
        <button type="button" onClick={() => setOpen((o) => !o)}>{open ? 'Hide' : `List (${sales.length})`}</button>
      </div>
      <div className="aggrow">
        <div className="payseg">
          <button type="button" aria-pressed={platform === 'zomato'} onClick={() => setPlatform('zomato')}>Zomato</button>
          <button type="button" aria-pressed={platform === 'swiggy'} onClick={() => setPlatform('swiggy')}>Swiggy</button>
        </div>
        <input className="f2" inputMode="decimal" placeholder="₹ amount" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} onKeyDown={(e) => { if (e.key === 'Enter') void add() }} />
        <button type="button" className="btn" disabled={saving} onClick={() => void add()}>{saving ? '…' : 'Add'}</button>
      </div>
      {open && <div className="agglist">
        {sales.length ? sales.map((x) => (
          <div key={x.id}><span className={`aggtag ${x.platform}`}>{x.platform === 'zomato' ? 'Zomato' : 'Swiggy'}</span><b>{rs(x.amount_paise)}</b><small>{ist(x.created_at)}{x.created_by_name ? ` · ${x.created_by_name}` : ''}</small><button type="button" aria-label="Remove entry" onClick={() => void remove(x)}>✕</button></div>
        )) : <div className="none">Nothing entered today</div>}
      </div>}
    </div>
  )
}

const PosTile = memo(function PosTile({ item: i, qty, warn, onAdd }: { item: DMenuItem; qty: number; warn: string; onAdd: (i: DMenuItem) => void }) {
  return (
    <button className={`pitem ${i.is_active ? '' : 'off'}`} onClick={() => onAdd(i)}>
      {qty ? <span className="qb">{qty}</span> : null}
      {warn && <span className={`pstock ${warn}`}>{warn === 'out' ? 'Out' : `${i.stock_qty} left`}</span>}
      <Img src={i.image_url} className="pthumb" />
      <span className="pbody"><b>{i.name}</b><i>{rs(i.price_paise)}</i></span>
    </button>
  )
})
