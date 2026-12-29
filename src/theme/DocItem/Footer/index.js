import React, {useState} from 'react';
import {useDoc} from '@docusaurus/plugin-content-docs/client';
import Footer from '@theme-original/DocItem/Footer';
import styles from './styles.module.css';

function SourcePath({source}) {
  const [status, setStatus] = useState('');
  async function copy() {
    try {
      await navigator.clipboard.writeText(source);
      setStatus('已复制');
    } catch {
      setStatus('请选中路径复制');
    }
  }

  return (
    <div className={styles.source}>
      <span>源文件</span>
      <code>{source}</code>
      <button type="button" onClick={copy} onBlur={() => setStatus('')} aria-live="polite">
        {status || '复制路径'}
      </button>
    </div>
  );
}

export default function DocItemFooter(props) {
  // Use the actual tracked path, including numeric prefixes and extension.
  // The permalink intentionally omits both and cannot be reversed reliably.
  const {metadata} = useDoc();
  const source = metadata.source.replace(/^@site\//, '');
  return (
    <>
      <Footer {...props} />
      {source.startsWith('docs/') && <SourcePath key={source} source={source} />}
    </>
  );
}
