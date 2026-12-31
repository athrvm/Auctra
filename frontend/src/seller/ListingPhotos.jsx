import { RiArrowDownLine, RiArrowUpLine, RiUpload2Line } from "@remixicon/react";
import { useRef, useState } from "react";
import { Button } from "@/components/base/buttons/button";
import { SellerPhoto } from "./sellerControls";

const photoTypes = ["image/jpeg", "image/png", "image/webp"];
const maxBytes = 5 * 1024 * 1024;

export function ListingPhotos({ product, editable, pending, update, feedback }) {
  const input = useRef(null);
  const replacing = useRef(null);
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState(null);
  const photos = product.images;

  function pick(id) {
    replacing.current = id;
    input.current.multiple = id === null;
    input.current.click();
  }

  function upload(event) {
    const files = Array.from(event.currentTarget.files);
    event.currentTarget.value = "";
    if (!files.length) return;
    const id = replacing.current;
    if (files.length > (id ? 1 : 8 - photos.length)) {
      setError(id ? "Choose one replacement photo." : "A listing can have up to eight photos.");
      return;
    }
    if (files.some(file => !photoTypes.includes(file.type) || file.size > maxBytes)) {
      setError("Choose JPEG, PNG, or WebP photos up to 5 MB each.");
      return;
    }
    setError("");
    const form = new FormData();
    for (const file of files) form.append("images", file);
    update("photos", id ? "/images/" + id : "/images", {
      method: id ? "PUT" : "POST", form, timeout: 90000,
    }, id ? "Photo replaced." : "Photos uploaded.");
  }

  function move(index, direction) {
    const ids = photos.map(photo => photo.id);
    const next = index + direction;
    [ids[index], ids[next]] = [ids[next], ids[index]];
    return update("photos", "/images/order", { method: "PUT", data: { ids } }, "Photo order saved.");
  }

  function remove(id) {
    setRemoving(null);
    return update("photos", "/images/" + id, { method: "DELETE" }, "Photo removed.");
  }

  return (
    <section className="seller-section" aria-labelledby="seller-photos-heading">
      <div className="seller-section-heading">
        <div><h2 id="seller-photos-heading">Photos</h2><p>{photos.length} of 8 photos{photos.length > 0 ? ". The first photo is the cover." : "."}</p></div>
        {editable && photos.length < 8 && (
          <Button className="action" variant="secondary" leadingIcon={RiUpload2Line} disabled={pending}
            onClick={() => pick(null)}>Upload photos</Button>
        )}
      </div>
      {editable && (
        <>
          <input ref={input} type="file" name="listingPhotos" hidden accept={photoTypes.join(",")} onChange={upload} />
          <p className="seller-muted">JPEG, PNG or WebP. Up to 5 MB per photo.</p>
          {product.status === "published" && photos.length === 1 && <p className="seller-muted">Keep a cover photo or unpublish the listing before removing it.</p>}
        </>
      )}
      {error && <p className="account-feedback account-error" role="alert">{error}</p>}
      {feedback}
      {photos.length > 0 && (
        <ol className="seller-photos">
          {photos.map((photo, index) => {
            const number = index + 1;
            return (
              <li key={photo.id}>
                <SellerPhoto image={photo} alt={"Listing photo " + number} version={product.updatedAt} />
                <div className="seller-photo-detail">
                  <strong>{index === 0 ? "Cover photo" : "Photo " + number}</strong>
                  {editable && (removing === photo.id ? (
                    <div className="seller-actions">
                      <Button className="action" variant="danger" disabled={pending} onClick={() => remove(photo.id)}>Confirm remove photo</Button>
                      <Button className="action" variant="secondary" onClick={() => setRemoving(null)}>Keep photo</Button>
                    </div>
                  ) : (
                    <div className="seller-actions seller-photo-actions">
                      {photos.length > 1 && (
                        <>
                          <Button iconOnly className="action" variant="secondary" leadingIcon={RiArrowUpLine}
                            aria-label={"Move photo " + number + " earlier"} disabled={pending || index === 0} onClick={() => move(index, -1)} />
                          <Button iconOnly className="action" variant="secondary" leadingIcon={RiArrowDownLine}
                            aria-label={"Move photo " + number + " later"} disabled={pending || index === photos.length - 1} onClick={() => move(index, 1)} />
                        </>
                      )}
                      <Button className="action" variant="secondary" aria-label={"Replace photo " + number} disabled={pending}
                        onClick={() => pick(photo.id)}>Replace</Button>
                      <Button className="action" variant="secondary" aria-label={"Remove photo " + number}
                        disabled={pending || (product.status === "published" && photos.length === 1)}
                        onClick={() => setRemoving(photo.id)}>Remove</Button>
                    </div>
                  ))}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
