import { useState } from "react";
import { Form } from "react-aria-components";
import { Button } from "@/components/base/buttons/button";
import { Input } from "@/components/base/input/input";
import { Textarea } from "@/components/base/textarea/textarea";
import { ActionFeedback } from "@/account/forms";
import { SellerPhoto, SellerSelect } from "./sellerControls";

const visibilityOptions = [{ id: "public", label: "Public" }, { id: "unlisted", label: "Unlisted" }];
const extensionOptions = [{ id: "enabled", label: "Enabled" }, { id: "disabled", label: "Disabled" }];

function asRupees(paise) {
  return paise == null ? "" : (paise / 100).toFixed(2);
}

function priceInPaise(text, label, { optional = false, minimum = 1, maximum = 1000000000000 } = {}) {
  if (!text && optional) return null;
  if (!/^\d{1,11}(\.\d{1,2})?$/.test(text))
    throw new Error(label + " must be an amount in rupees with up to two decimal places.");
  const [rupees, fraction = ""] = text.split(".");
  const paise = Number(rupees) * 100 + Number(fraction.padEnd(2, "0"));
  if (paise < minimum || paise > maximum) throw new Error(label + " is outside the allowed range.");
  return paise;
}

const priceFields = [
  ["startingPrice", "Starting bid", true],
  ["minimumIncrement", "Minimum increment", true],
  ["reservePrice", "Reserve price", false],
  ["buyNowPrice", "Buy Now price", false],
  ["shippingCharges", "Shipping charge", false],
];

export function AuctionForm({ auction, product, action, locked, onDirty = () => {}, onSave }) {
  const [visibility, setVisibility] = useState(auction?.visibility ?? "public");
  const [enabled, setEnabled] = useState(auction?.antiSniping?.enabled ?? true);
  const [error, setError] = useState("");
  const [photo, setPhoto] = useState(
    product.images.some(image => image.id === auction?.thumbnailId) ? auction.thumbnailId : product.cover?.id,
  );
  const pending = locked || action?.pending;
  const thumbnailOptions = product.images.map((image, index) => ({
    id: image.id, label: index === 0 ? "Photo 1 (listing cover)" : "Photo " + (index + 1),
  }));

  function submit(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const value = name => fields.get(name).trim();
    let data;
    try {
      data = {
        title: value("title"),
        description: value("description"),
        startingPrice: priceInPaise(value("startingPrice"), "Starting bid"),
        minimumIncrement: priceInPaise(value("minimumIncrement"), "Minimum increment"),
        reservePrice: priceInPaise(value("reservePrice"), "Reserve price", { optional: true }),
        buyNowPrice: priceInPaise(value("buyNowPrice"), "Buy Now price", { optional: true }),
        shippingCharges: value("shippingCharges")
          ? priceInPaise(value("shippingCharges"), "Shipping charge", { minimum: 0, maximum: 1000000000 })
          : 0,
        durationSeconds: Number(value("durationSeconds")),
        quantity: Number(value("quantity")),
        visibility,
        thumbnailId: photo,
        antiSniping: {
          enabled,
          windowSeconds: enabled ? Number(value("windowSeconds")) : auction?.antiSniping?.windowSeconds ?? 15,
          extensionSeconds: enabled ? Number(value("extensionSeconds")) : auction?.antiSniping?.extensionSeconds ?? 15,
        },
      };
    } catch (err) {
      setError(err.message);
      return;
    }
    if (data.reservePrice !== null && data.reservePrice < data.startingPrice) {
      setError("The reserve price must meet the starting bid.");
      return;
    }
    if (data.buyNowPrice !== null && data.buyNowPrice < (data.reservePrice ?? data.startingPrice)) {
      setError("The Buy Now price must meet the starting bid and any reserve price.");
      return;
    }
    setError("");
    onSave(data);
  }

  return (
    <Form className="account-form seller-form" onSubmit={submit} onChange={() => onDirty(true)}>
      <fieldset disabled={pending}>
        <Input label="Auction title" name="title" maxLength={150} isRequired
          defaultValue={auction?.title ?? product.title} fieldClassName="account-field" />
        <Textarea label="Auction description" name="description" maxLength={4000} isRequired
          defaultValue={auction?.description ?? product.description ?? ""} fieldClassName="account-field" />
        <div className="seller-fields">
          {priceFields.map(([name, label, required]) => (
            <Input key={name} label={label + " (₹)"} name={name} inputMode="decimal" isRequired={required}
              defaultValue={asRupees(auction?.[name])} maxLength={14} fieldClassName="account-field" />
          ))}
          <Input label="Duration (seconds)" name="durationSeconds" type="number" min={10} max={604800}
            step={1} isRequired defaultValue={String(auction?.durationSeconds ?? 900)}
            hint="10 seconds to 7 days. 900 seconds is 15 minutes." fieldClassName="account-field" />
          <Input label="Lot quantity" name="quantity" type="number" min={1} max={product.available}
            step={1} isRequired defaultValue={String(auction?.quantity ?? 1)} fieldClassName="account-field" />
          <SellerSelect label="Visibility" options={visibilityOptions} value={visibility} isDisabled={pending}
            onChange={value => { setVisibility(value); onDirty(true); }} />
        </div>
        {visibility === "unlisted" && <p className="seller-muted">Anyone with the auction link can open it.</p>}
        <div className="seller-cover-picker">
          <SellerPhoto image={product.images.find(image => image.id === photo)} alt="Selected auction cover" />
          <SellerSelect label="Auction cover" options={thumbnailOptions} value={photo} isDisabled={pending}
            onChange={value => { setPhoto(value); onDirty(true); }} />
        </div>
        <div className="seller-specs">
          <SellerSelect label="Extra time after late bids" options={extensionOptions}
            value={enabled ? "enabled" : "disabled"} isDisabled={pending}
            onChange={value => { setEnabled(value === "enabled"); onDirty(true); }} />
          {enabled && (
            <div className="seller-fields">
              <Input label="Late bid window (seconds)" name="windowSeconds" type="number" min={1} max={300}
                step={1} isRequired defaultValue={String(auction?.antiSniping?.windowSeconds ?? 15)} fieldClassName="account-field" />
              <Input label="Time added (seconds)" name="extensionSeconds" type="number" min={1} max={300}
                step={1} isRequired defaultValue={String(auction?.antiSniping?.extensionSeconds ?? 15)} fieldClassName="account-field" />
            </div>
          )}
        </div>
      </fieldset>
      {error && <p className="account-feedback account-error" role="alert">{error}</p>}
      {action && <ActionFeedback action={action} />}
      <Button className="action account-submit" type="submit" disabled={pending}>
        {pending && action ? "Saving…" : auction ? "Save auction settings" : "Create auction draft"}
      </Button>
    </Form>
  );
}
