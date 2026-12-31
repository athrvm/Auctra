import { useEffect, useState } from "react";
import { Form } from "react-aria-components";
import { Button } from "@/components/base/buttons/button";
import { Input } from "@/components/base/input/input";
import { Select, SelectItem } from "@/components/base/select/select";

export default function CatalogueFilters({ q, category, categories, onApply }) {
  const [search, setSearch] = useState(q);
  const [selected, setSelected] = useState(category || "all");
  useEffect(() => {
    setSearch(q);
    setSelected(category || "all");
  }, [q, category]);
  const parents = new Map(categories.map(row => [row._id, row.name]));
  return (
    <Form className="catalogue-filters" aria-label="Filter auctions" onSubmit={event => {
      event.preventDefault();
      const keyword = search.trim();
      setSearch(keyword);
      onApply(keyword, selected === "all" ? "" : selected);
    }}>
      <Input label="Search lots" name="q" value={search} onChange={setSearch} maxLength={100}
        placeholder="Try camera or ceramics" fieldClassName="catalogue-search" />
      <Select label="Category" value={selected} onChange={setSelected} triggerClassName="catalogue-control">
        <SelectItem id="all">All categories</SelectItem>
        {category && !parents.has(category) && <SelectItem id={category}>Selected category</SelectItem>}
        {categories.map(row => (
          <SelectItem key={row._id} id={row._id}>{row.parent ? parents.get(row.parent) + " / " : ""}{row.name}</SelectItem>
        ))}
      </Select>
      <Button type="submit" className="action">Search</Button>
    </Form>
  );
}
