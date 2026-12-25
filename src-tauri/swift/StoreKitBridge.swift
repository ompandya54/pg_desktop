import Foundation
import StoreKit

private func jsonCString(_ dict: [String: Any]) -> UnsafeMutablePointer<CChar>? {
    guard let data = try? JSONSerialization.data(withJSONObject: dict),
          let str = String(data: data, encoding: .utf8) else {
        return strdup("{\"error\":\"JSON encoding failed\"}")
    }
    return strdup(str)
}

@_cdecl("sk_free_string")
public func skFreeString(_ ptr: UnsafeMutablePointer<CChar>?) {
    if let ptr = ptr {
        free(ptr)
    }
}

@_cdecl("sk_fetch_product")
public func skFetchProduct(_ productIdPtr: UnsafePointer<CChar>) -> UnsafeMutablePointer<CChar>? {
    let productId = String(cString: productIdPtr)
    guard #available(macOS 12.0, *) else {
        return jsonCString(["error": "StoreKit 2 requires macOS 12.0 or later."])
    }
    let sem = DispatchSemaphore(value: 0)
    var out: [String: Any] = ["error": "Product not found"]
    Task.detached {
        do {
            let products = try await Product.products(for: [productId])
            if let p = products.first {
                out = [
                    "id": p.id,
                    "displayName": p.displayName,
                    "description": p.description,
                    "displayPrice": p.displayPrice,
                    "price": NSDecimalNumber(decimal: p.price).doubleValue,
                ]
            }
        } catch {
            out = ["error": error.localizedDescription]
        }
        sem.signal()
    }
    sem.wait()
    return jsonCString(out)
}

@_cdecl("sk_purchase_product")
public func skPurchaseProduct(_ productIdPtr: UnsafePointer<CChar>) -> UnsafeMutablePointer<CChar>? {
    let productId = String(cString: productIdPtr)
    guard #available(macOS 12.0, *) else {
        return jsonCString(["error": "StoreKit 2 requires macOS 12.0 or later."])
    }
    let sem = DispatchSemaphore(value: 0)
    var out: [String: Any] = ["error": "Purchase failed"]
    Task.detached {
        do {
            let products = try await Product.products(for: [productId])
            guard let product = products.first else {
                out = ["error": "Subscription product '\(productId)' not found in App Store Connect."]
                sem.signal()
                return
            }
            let result = try await product.purchase()
            switch result {
            case .success(let verification):
                switch verification {
                case .verified(let tx):
                    await tx.finish()
                    let expMs = tx.expirationDate?.timeIntervalSince1970 ?? (Date().timeIntervalSince1970 + 365 * 86400)
                    out = [
                        "success": true,
                        "productId": tx.productID,
                        "transactionId": String(tx.id),
                        "expiresAtMs": Int64(expMs * 1000),
                    ]
                case .unverified(_, let err):
                    out = ["error": "Unverified transaction: \(err.localizedDescription)"]
                }
            case .userCancelled:
                out = ["cancelled": true]
            case .pending:
                out = ["error": "Purchase is pending approval."]
            @unknown default:
                out = ["error": "Unknown purchase result."]
            }
        } catch {
            out = ["error": error.localizedDescription]
        }
        sem.signal()
    }
    sem.wait()
    return jsonCString(out)
}

@_cdecl("sk_restore_purchases")
public func skRestorePurchases(_ productIdPtr: UnsafePointer<CChar>) -> UnsafeMutablePointer<CChar>? {
    let productId = String(cString: productIdPtr)
    guard #available(macOS 12.0, *) else {
        return jsonCString(["error": "StoreKit 2 requires macOS 12.0 or later."])
    }
    let sem = DispatchSemaphore(value: 0)
    var out: [String: Any] = ["active": false]
    Task.detached {
        do {
            try await AppStore.sync()
            for await result in Transaction.currentEntitlements {
                if case .verified(let tx) = result, tx.productID == productId {
                    let expMs = tx.expirationDate?.timeIntervalSince1970 ?? (Date().timeIntervalSince1970 + 365 * 86400)
                    out = [
                        "active": true,
                        "productId": tx.productID,
                        "transactionId": String(tx.id),
                        "expiresAtMs": Int64(expMs * 1000),
                    ]
                    break
                }
            }
        } catch {
            out = ["error": error.localizedDescription]
        }
        sem.signal()
    }
    sem.wait()
    return jsonCString(out)
}
