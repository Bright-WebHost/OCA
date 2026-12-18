"use client";

import { useState } from "react";
import { motion } from "framer-motion";
import { Briefcase, Check, Home, MapPin, X } from "lucide-react";
import type { DeliveryRules } from "../lib/ordering";
import type { DeliveryAddress } from "../lib/address";

const CITY = "";

/**
 * "Add delivery address" bottom sheet, laid out like Fried King / Zomato:
 * pincode first (optional, validated against rules), flat / building, area, landmark, Home / Work / Other tag.
 */
export default function AddressSheet({
  rules,
  initial,
  onSave,
  onClose,
}: {
  rules: DeliveryRules | null;
  initial?: Partial<DeliveryAddress> | null;
  onSave: (a: DeliveryAddress) => void;
  onClose: () => void;
}) {
  const [pincode, setPincode] = useState(initial?.pincode ?? "");
  const [house, setHouse] = useState("");
  const [area, setArea] = useState(initial?.text ?? "");
  const [landmark, setLandmark] = useState("");
  const known = ["Home", "Work"];
  const [tag, setTag] = useState(
    initial?.label && !known.includes(initial.label)
      ? "Other"
      : initial?.label || "Home",
  );
  const [other, setOther] = useState(
    initial?.label && !known.includes(initial.label) ? initial.label : "",
  );
  const [error, setError] = useState("");

  const restricted = (rules?.pincodes.length ?? 0) > 0;
  const match = rules?.pincodes.includes(pincode);
  const complete = !pincode || /^\d{6}$/.test(pincode);
  const deliverable = !pincode ? null : restricted ? Boolean(match) : true;

  const save = () => {
    if (!complete)
      return setError("Enter a valid 6-digit pincode, or leave it blank.");
    if (deliverable === false)
      return setError(`Sorry, we do not deliver to ${pincode} yet.`);
    if (!house.trim() && !initial?.text)
      return setError(
        "Enter your flat / house number or building name.",
      );
    if (!area.trim()) return setError("Enter your area or street.");
    const text = [
      house.trim(),
      area.trim(),
      landmark.trim() ? `Near ${landmark.trim()}` : "",
      CITY,
    ]
      .filter(Boolean)
      .join(", ");
    onSave({
      label: tag === "Other" ? other.trim().slice(0, 30) || "Other" : tag,
      text,
      pincode,
    });
  };

  return (
    <motion.div
      className="fkModalOverlay"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onClick={onClose}
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-label="Add delivery address"
        className="fkModalSheet"
        initial={{ y: "100%" }}
        animate={{ y: 0 }}
        exit={{ y: "100%" }}
        transition={{ type: "spring", damping: 28, stiffness: 320 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="fkSheetHeader">
          <h2>Add address</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="fkCloseBtn"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="ttDividerGold" />

        <div className="fkSheetContent">
          <div className="fkField">
            <label htmlFor="addr-pin" className="fkLabel">
              Pincode <span className="fkOptional">(optional)</span>
            </label>
            <div
              className={`fkInputWrap ${
                deliverable === false
                  ? "isInvalid"
                  : deliverable === true
                    ? "isValid"
                    : ""
              }`}
            >
              <MapPin className="fkInputIcon" />
              <input
                id="addr-pin"
                className="fkInput"
                inputMode="numeric"
                autoComplete="postal-code"
                maxLength={6}
                placeholder="6-digit pincode (optional)"
                value={pincode}
                onChange={(e) => {
                  setPincode(e.target.value.replace(/\D/g, "").slice(0, 6));
                  setError("");
                }}
              />
              {deliverable === true && (
                <Check className="fkInputValidIcon" strokeWidth={3} />
              )}
            </div>
            {deliverable === true && (
              <p className="fkMsgSuccess">
                ✓ We deliver here · {CITY}
              </p>
            )}
            {deliverable === false && (
              <p className="fkMsgError">
                Sorry, we do not deliver to this pincode yet.
              </p>
            )}
            {restricted && !complete && (
              <p className="fkMsgHint">
                We deliver to: {rules!.pincodes.join(", ")}
              </p>
            )}
          </div>

          <div className="fkField">
            <input
              className="fkInputBlock"
              placeholder="Flat / House no. / Building name *"
              autoComplete="address-line1"
              value={house}
              onChange={(e) => {
                setHouse(e.target.value);
                setError("");
              }}
            />
          </div>

          <div className="fkField">
            <input
              className="fkInputBlock"
              placeholder="Area / Street / Locality *"
              autoComplete="address-line2"
              value={area}
              onChange={(e) => {
                setArea(e.target.value);
                setError("");
              }}
            />
          </div>

          <div className="fkField">
            <input
              className="fkInputBlock"
              placeholder="Landmark (optional)"
              value={landmark}
              onChange={(e) => setLandmark(e.target.value)}
            />
          </div>

          <p className="fkCityNote">City: {CITY}, Karnataka</p>

          <div className="fkField">
            <p className="fkLabel">Save as</p>
            <div className="fkTagGroup">
              {[
                { k: "Home", icon: <Home className="w-3.5 h-3.5" /> },
                { k: "Work", icon: <Briefcase className="w-3.5 h-3.5" /> },
                { k: "Other", icon: <MapPin className="w-3.5 h-3.5" /> },
              ].map(({ k, icon }) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setTag(k)}
                  aria-pressed={tag === k}
                  className={`fkTagBtn ${tag === k ? "isActive" : ""}`}
                >
                  {icon} <span>{k}</span>
                </button>
              ))}
            </div>
            {tag === "Other" && (
              <input
                className="fkInputBlock"
                style={{ marginTop: "0.5rem" }}
                placeholder="Name this place (e.g. Mom's house)"
                maxLength={30}
                value={other}
                onChange={(e) => setOther(e.target.value)}
              />
            )}
          </div>

          {error && <p className="fkAlertBanner" role="alert">{error}</p>}
        </div>

        <div className="fkSheetFooter">
          <button
            type="button"
            onClick={save}
            className="fkPrimaryBtn"
          >
            Save address
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
}
