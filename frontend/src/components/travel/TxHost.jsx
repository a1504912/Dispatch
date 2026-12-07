import { useEffect, useState } from "react";
import { listTransactions } from "../../api/ledger";
import { listLedgerCategories } from "../../api/ledgerCategories";
import TransactionModal from "../TransactionModal.jsx";

/** 在旅遊頁直接記帳：用跟記帳頁同一個視窗，所屬行程預先選好這趟。 */
export default function TxHost({ initial, onClose, onSaved, fxHint }) {
  const [cats, setCats] = useState([]);
  const [txs, setTxs] = useState([]);
  useEffect(() => {
    listLedgerCategories().then(setCats).catch(() => setCats([]));
    listTransactions().then(setTxs).catch(() => setTxs([]));
  }, []);
  return <TransactionModal open initial={initial} categories={cats} txs={txs} onClose={onClose} onSaved={onSaved} fxHint={fxHint} />;
}
