import { useRef, useState } from "react";
import { Form } from "react-aria-components";
import { Button } from "@/components/base/buttons/button";
import { Input } from "@/components/base/input/input";
import { Textarea } from "@/components/base/textarea/textarea";
import { ActionFeedback } from "@/account/forms";
import { useApi } from "@/lib/useApi";
import { SellerSelect } from "./sellerControls";

const conditions = [
  ["none", "Choose condition"], ["new", "New"], ["like-new", "Like new"],
  ["good", "Good"], ["fair", "Fair"], ["used", "Used"],
].map(([id, label]) => ({ id, label }));

function categoriesFor(rows, parent, selected, emptyLabel) {
  const options = [{ id: "none", label: emptyLabel }];
  for (const row of rows) {
    if ((row.parent ?? null) === parent) options.push({ id: row._id, label: row.name });
  }
  if (!options.some(option => option.id === selected))
    options.push({ id: selected, label: "Previously selected category" });
  return options;
}

export function ListingForm({ product, onSave, onDirty = () => {}, action, locked }) {
  const [category, setCategory] = useState(product?.category ?? "none");
  const [subcategory, setSubcategory] = useState(product?.subcategory ?? "none");
  const [condition, setCondition] = useState(product?.condition ?? "none");
  const [specs, setSpecs] = useState(() => (product?.specifications ?? []).map((_, index) => index));
  const [error, setError] = useState("");
  const [categoryRevision, retryCategories] = useState(0);
  const nextSpec = useRef(specs.length);
  const categories = useApi("/categories", { revision: categoryRevision });
  const rows = categories.data?.categories ?? [];
  const byIndex = product?.specifications ?? [];
  const published = product?.status === "published";
  const pending = locked || action?.pending;

  function changeCategory(value) {
    setCategory(value);
    setSubcategory("none");
    onDirty(true);
  }

  function addSpec() {
    setSpecs([...specs, nextSpec.current++]);
    onDirty(true);
  }

  function submit(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const text = name => fields.get(name).trim();
    const names = fields.getAll("specName");
    const values = fields.getAll("specValue");
    const specifications = names.map((name, index) => ({ name: name.trim(), value: values[index].trim() }))
      .filter(spec => spec.name || spec.value);
    if (specifications.some(spec => !spec.name || !spec.value)) {
      setError("Enter a name and value for each specification.");
      return;
    }
    const fieldsToSave = {
      title: text("title"),
      description: text("description") || null,
      brand: text("brand") || null,
      shipping: text("shipping") || null,
      quantity: Number(text("quantity")),
      category: category === "none" ? null : category,
      subcategory: subcategory === "none" ? null : subcategory,
      condition: condition === "none" ? null : condition,
      specifications,
    };
    if (published && [fieldsToSave.description, fieldsToSave.category, fieldsToSave.condition, fieldsToSave.shipping].some(value => value === null)) {
      setError("Published listings need a description, category, condition, and shipping details.");
      return;
    }
    setError("");
    if (!product) {
      action.run(() => onSave(Object.fromEntries(Object.entries(fieldsToSave).filter(([, value]) => value !== null))));
    } else {
      onSave(fieldsToSave);
    }
  }

  return (
    <Form className="account-form seller-form" onSubmit={submit} onChange={() => onDirty(true)}>
      <fieldset disabled={pending}>
        <Input label="Listing title" name="title" maxLength={150} defaultValue={product?.title} isRequired fieldClassName="account-field" />
        <Textarea label="Description" name="description" maxLength={4000} defaultValue={product?.description ?? ""}
          isRequired={published} fieldClassName="account-field" />
        <div className="seller-fields">
          <Input label="Brand" name="brand" maxLength={80} defaultValue={product?.brand ?? ""} fieldClassName="account-field" />
          <SellerSelect label="Condition" options={conditions} value={condition}
            onChange={value => { setCondition(value); onDirty(true); }} isDisabled={pending} />
          <SellerSelect label="Category" options={categoriesFor(rows, null, category, "Choose category")}
            value={category} onChange={changeCategory} isDisabled={pending || categories.loading} />
          <SellerSelect label="Subcategory" options={categoriesFor(rows, category, subcategory, "No subcategory")}
            value={subcategory} onChange={value => { setSubcategory(value); onDirty(true); }}
            isDisabled={pending || categories.loading || category === "none"} />
        </div>
        {categories.error && (
          <div className="seller-state">
            <p role="alert">Couldn’t load categories.</p>
            <Button variant="secondary" className="action" onClick={() => retryCategories(value => value + 1)}>Retry categories</Button>
          </div>
        )}
        <div className="seller-fields">
          <Input label="Total stock" name="quantity" type="number" min={0} max={1000000} step={1}
            isRequired defaultValue={String(product?.quantity ?? 1)} fieldClassName="account-field" />
          <Input label="Shipping details" name="shipping" maxLength={500} defaultValue={product?.shipping ?? ""}
            isRequired={published} fieldClassName="account-field" />
        </div>
        <div className="seller-specs">
          <h3>Specifications</h3>
          {specs.map((id, index) => (
            <div className="seller-spec-row" key={id}>
              <Input label={"Specification " + (index + 1) + " name"} name="specName" maxLength={60}
                defaultValue={byIndex[id]?.name} fieldClassName="account-field" />
              <Input label={"Specification " + (index + 1) + " value"} name="specValue" maxLength={200}
                defaultValue={byIndex[id]?.value} fieldClassName="account-field" />
              <Button className="action" variant="secondary" aria-label={"Remove specification " + (index + 1)}
                onClick={() => { setSpecs(specs.filter(key => key !== id)); onDirty(true); }}>Remove</Button>
            </div>
          ))}
          {specs.length < 30 && <Button className="action" variant="secondary" onClick={addSpec}>Add specification</Button>}
        </div>
      </fieldset>
      {error && <p role="alert" className="account-feedback account-error">{error}</p>}
      {action && <ActionFeedback action={action} />}
      <Button className="action account-submit" type="submit" disabled={pending}>
        {pending && action ? "Saving…" : product ? "Save listing" : "Create draft"}
      </Button>
    </Form>
  );
}
