---
title: "client-go 中的 informer 源码分析"
sidebar_label: "05. client-go 中的 informer 源码分析"
sidebar_position: 5
description: "从 Reflector 的初始化、增量观察、断流恢复与本地重同步读懂 Informer，并区分 API 请求量和回调压力。"
tags: [Kubernetes, 开发指南, PartII, 学习路线]
---

# client-go 中的 informer 源码分析

一个刚重启的控制器收到三千个 Add 回调，集群里却没有新建任何对象。另一个控制器每隔半小时出现一次 reconcile 高峰，API Server 的 LIST 数量没变。要解释这两种现象，得把上游取数、本地缓存和业务处理分开。

本文按组件读调用关系。代码片段用于理解关键操作，省略上下文、错误分支和版本差异，不是可以直接拼装的完整实现。第 5 节另用明确的源码版本对照真实分支。

![client-go informer](/images/k8s/develop/client-go-informer-sourcecode-analyse/client-go-informer.webp)

## 1. 前言 {/* #前言 */}

Kubernetes 作为云原生时代的操作系统，其声明式 API 和控制器模式是整个生态系统的基石。无论是为了深入理解 Kubernetes 的工作原理，还是基于 client-go 开发自定义控制器，掌握 informer 机制都至关重要。

client-go 是 Kubernetes 官方提供的 Go 语言客户端库，其中的 informer 机制实现了高效的资源监听和本地缓存，是构建控制器的核心组件。

### 1.1 基本使用示例 {/* #基本使用示例 */}

以下是相关的示例代码：

```go
// 创建 informer factory
kubeInformerFactory := kubeinformers.NewSharedInformerFactory(kubeClient, time.Second*30)

// 获取特定资源的 informer
deploymentInformer := kubeInformerFactory.Apps().V1().Deployments()
deploymentLister := deploymentInformer.Lister()

// 添加事件处理器
deploymentInformer.Informer().AddEventHandler(cache.ResourceEventHandlerFuncs{
    AddFunc: func(obj interface{}) {
        // 对象首次进入当前观察视图，也可能来自初始化快照
    },
    UpdateFunc: func(oldObj, newObj interface{}) {
        // 处理资源更新事件
    },
    DeleteFunc: func(obj interface{}) {
        // 处理资源删除事件
    },
})

// 启动所有 informer
kubeInformerFactory.Start(stopCh)

// 等待缓存同步
kubeInformerFactory.WaitForCacheSync(stopCh)
```

## 2. 核心组件架构 {/* #核心组件架构 */}

informer 机制由以下几个核心组件构成：

- **SharedInformerFactory**: 统一管理多个资源的 informer 实例
- **SharedIndexInformer**: 单个资源的 informer 实现
- **Reflector**: 负责与 API Server 交互，执行 List & Watch 操作
- **DeltaFIFO**: 增量事件队列，存储资源变更事件
- **Indexer**: 本地缓存存储，支持索引查询
- **SharedProcessor**: 事件分发器，将事件分发给注册的处理器

## 3. SharedInformerFactory 详解 {/* #sharedinformerfactory-详解 */}

### 3.1 结构定义 {/* #结构定义 */}

以下是相关的定义示例：

```go
type sharedInformerFactory struct {
    client           kubernetes.Interface      // Kubernetes 客户端
    namespace        string                   // 监听的命名空间
    tweakListOptions internalinterfaces.TweakListOptionsFunc
    lock             sync.Mutex
    defaultResync    time.Duration           // 默认重同步周期
    customResync     map[reflect.Type]time.Duration // 自定义重同步配置
    informers        map[reflect.Type]cache.SharedIndexInformer // informer 集合
    startedInformers map[reflect.Type]bool   // 已启动的 informer 标记
}
```

### 3.2 关键方法 {/* #关键方法 */}

#### 3.2.1 创建 Factory {/* #创建-factory */}

以下是相关的定义示例：

```go
func NewSharedInformerFactoryWithOptions(client kubernetes.Interface, defaultResync time.Duration, options ...SharedInformerOption) SharedInformerFactory {
    factory := &sharedInformerFactory{
        client:           client,
        namespace:        v1.NamespaceAll, // 默认监听所有命名空间
        defaultResync:    defaultResync,
        informers:        make(map[reflect.Type]cache.SharedIndexInformer),
        startedInformers: make(map[reflect.Type]bool),
        customResync:     make(map[reflect.Type]time.Duration),
    }

    // 应用配置选项
    for _, opt := range options {
        factory = opt(factory)
    }

    return factory
}
```

#### 3.2.2 启动所有 Informer {/* #启动所有-informer */}

以下是相关的代码示例：

```go
func (f *sharedInformerFactory) Start(stopCh <-chan struct{}) {
    f.lock.Lock()
    defer f.lock.Unlock()

    for informerType, informer := range f.informers {
        if !f.startedInformers[informerType] {
            go informer.Run(stopCh)
            f.startedInformers[informerType] = true
        }
    }
}
```

#### 3.2.3 等待缓存同步 {/* #等待缓存同步 */}

以下是相关的代码示例：

```go
func (f *sharedInformerFactory) WaitForCacheSync(stopCh <-chan struct{}) map[reflect.Type]bool {
    informers := func() map[reflect.Type]cache.SharedIndexInformer {
        f.lock.Lock()
        defer f.lock.Unlock()

        informers := map[reflect.Type]cache.SharedIndexInformer{}
        for informerType, informer := range f.informers {
            if f.startedInformers[informerType] {
                informers[informerType] = informer
            }
        }
        return informers
    }()

    res := map[reflect.Type]bool{}
    for informType, informer := range informers {
        res[informType] = cache.WaitForCacheSync(stopCh, informer.HasSynced)
    }
    return res
}
```

## 4. SharedIndexInformer 实现 {/* #sharedindexinformer-实现 */}

### 4.1 结构定义 {/* #结构定义-1 */}

以下是相关的定义示例：

```go
type sharedIndexInformer struct {
    indexer                         Indexer              // 本地缓存
    controller                      Controller           // 控制器
    processor                       *sharedProcessor     // 事件处理器
    cacheMutationDetector          MutationDetector     // 缓存变更检测器
    listerWatcher                  ListerWatcher        // List & Watch 接口
    objectType                     runtime.Object       // 资源类型
    resyncCheckPeriod              time.Duration        // 重同步检查周期
    defaultEventHandlerResyncPeriod time.Duration       // 默认事件处理器重同步周期
    clock                          clock.Clock
    started, stopped               bool
    startedLock                    sync.Mutex
    blockDeltas                    sync.Mutex
}
```

### 4.2 核心运行逻辑 {/* #核心运行逻辑 */}

以下是相关的代码示例：

```go
func (s *sharedIndexInformer) Run(stopCh <-chan struct{}) {
    defer utilruntime.HandleCrash()

    // 创建 DeltaFIFO 队列
    fifo := NewDeltaFIFO(MetaNamespaceKeyFunc, s.indexer)

    // 配置控制器
    cfg := &Config{
        Queue:            fifo,
        ListerWatcher:    s.listerWatcher,
        ObjectType:       s.objectType,
        FullResyncPeriod: s.resyncCheckPeriod,
        RetryOnError:     false,
        ShouldResync:     s.processor.shouldResync,
        Process:          s.HandleDeltas, // 处理增量事件的方法
    }

    func() {
        s.startedLock.Lock()
        defer s.startedLock.Unlock()
        s.controller = New(cfg)
        s.started = true
    }()

    // 启动事件处理器
    processorStopCh := make(chan struct{})
    var wg wait.Group
    defer wg.Wait()
    defer close(processorStopCh)

    wg.StartWithChannel(processorStopCh, s.processor.run)

    // 启动控制器
    s.controller.Run(stopCh)
}
```

## 5. Reflector 组件 {/* #reflector-组件 */}

Reflector 负责与 API Server 交互，执行 List & Watch 操作：

### 5.1 List & Watch 流程 {/* #list--watch-流程 */}

以 [client-go v0.36.0 的 Reflector](https://raw.githubusercontent.com/kubernetes/client-go/v0.36.0/tools/cache/reflector.go) 为例。在 `ListAndWatchWithContext` 里先找 `useWatchList` 和 `fallbackToList`，再看初始化后传给后续观察逻辑的是否为已有流。以下是分支图，不把它误读为每次启动都要做两次全量读取。

```text
ListAndWatchWithContext
  ├─ 支持并选择 WatchList：临时保存初始事件，等初始结束标志
  │    ├─ 成功：用完整初始结果替换本地集合，继续消费该流
  │    └─ 返回需要回退的错误：改走传统路径
  └─ 传统路径：list → 从集合取得 RV → syncWith / Replace
                      → 以该进度开始 watch
```

假设集合版本 840，最后列出的对象版本 831。传统路径应把 **840** 作为后续观察的起点；处理新增事件后还要更新观察进度。仅把版本读进局部变量、却始终以起初的 `resourceVersion="0"` 建立观察，会丢掉这个关键联系。对照[分页与流式列表](../../architecture/05-API对象版本与ListWatch.md)看为什么普通的 ADDED 事件不能当作初始化已完成。

读取端的几个边界也不相同：Reflector 拿到初始集合，队列消费者将其纳入本地视图，业务处理器从自己的队列完成协调。`WaitForCacheSync` 的返回需要检查；缓存初始同步成功不等于所有外部操作已完成，更不保证此后永远没有观察延迟。

### 5.2 定时重同步机制 {/* #定时重同步机制 */}

以下是相关的代码示例：

```go
// 启动定时重同步
go func() {
    resyncCh, cleanup := r.resyncChan()
    defer cleanup()

    for {
        select {
        case <-resyncCh:
            if r.ShouldResync == nil || r.ShouldResync() {
                if err := r.store.Resync(); err != nil {
                    resyncerrc <- err
                    return
                }
            }
        case <-stopCh:
            return
        }
    }
}()
```

### 5.3 定时回调、重新观察与重新列举不是同一件事

| 观察到的变化 | 机制 | 要验证的证据 |
| --- | --- | --- |
| 每 30 分钟有一批更新回调，API 读量没涨 | 本地 Resync 把已知对象重新交给有需要的处理器 | 对象 UID、版本、回调周期和工作队列入队量 |
| 网络短断后 WATCH 数量增加，初始事件量不大 | 观察连接可能从已有进度续接 | 请求范围、起始版本、结束原因 |
| 返回历史过期，随后出现大批初始对象 | 客户端需要重建对应范围的视图 | 410、重列举页数或带初始事件的 WATCH |
| 每次发布均出现同一批对象的 Add | 每个新进程需要初始化自己的缓存 | 进程启动时间、Factory 数、资源类型和选择器 |

例如 4 个进程，每个进程有 3 个处理器，都关心同一范围内的 5000 个对象。若每个处理器各建独立观察，首轮要交付约 `4 × 3 × 5000 = 60000` 份对象。每个进程共用一份 Informer 后，上游约交付 20000 份；分给三个处理器的回调仍可能接近 60000 次。这里算的是对象交付量，不是 HTTP 请求数。

因此看到回调暴增，先查是否有无条件写回和重复入队，再决定是否调整重同步周期。把周期设为零并不能阻止断流恢复，也不能消除不同进程的冷启动。共享缓存前还要核对权限、命名空间、选择器和转换函数是否兼容。

## 6. DeltaFIFO 队列机制 {/* #deltafifo-队列机制 */}

DeltaFIFO 是 informer 的核心队列，存储资源的增量变更事件。

### 6.1 结构定义 {/* #结构定义-2 */}

以下是相关的定义示例：

```go
type DeltaFIFO struct {
    lock sync.RWMutex
    cond sync.Cond

    items map[string]Deltas          // 增量事件存储
    queue []string                   // FIFO 队列

    populated              bool      // 是否已填充数据
    initialPopulationCount int       // 初始数据数量

    keyFunc      KeyFunc             // 键值提取函数
    knownObjects KeyListerGetter     // 本地缓存引用

    closed     bool
    closedLock sync.Mutex
}

type Delta struct {
    Type   DeltaType    // 事件类型：Added/Updated/Deleted/Sync
    Object interface{}  // 资源对象
}

type Deltas []Delta // 同一资源的增量事件列表
```

### 6.2 关键操作 {/* #关键操作 */}

#### 6.2.1 批量替换（Replace） {/* #批量替换replace */}

以下是相关的代码示例：

```go
func (f *DeltaFIFO) Replace(list []interface{}, resourceVersion string) error {
    f.lock.Lock()
    defer f.lock.Unlock()

    keys := make(sets.String, len(list))

    // 添加新对象
    for _, item := range list {
        key, err := f.KeyOf(item)
        if err != nil {
            return KeyError{item, err}
        }
        keys.Insert(key)

        if err := f.queueActionLocked(Sync, item); err != nil {
            return fmt.Errorf("couldn't enqueue object: %v", err)
        }
    }

    // 处理已删除的对象
    if f.knownObjects != nil {
        knownKeys := f.knownObjects.ListKeys()
        for _, k := range knownKeys {
            if keys.Has(k) {
                continue
            }

            deletedObj, exists, err := f.knownObjects.GetByKey(k)
            if err != nil {
                return err
            }
            if !exists {
                continue
            }

            if err := f.queueActionLocked(Deleted, DeletedFinalStateUnknown{k, deletedObj}); err != nil {
                return err
            }
        }
    }

    if !f.populated {
        f.populated = true
        f.initialPopulationCount = len(list)
    }

    return nil
}
```

#### 6.2.2 弹出事件（Pop） {/* #弹出事件pop */}

以下是相关的代码示例：

```go
func (f *DeltaFIFO) Pop(process PopProcessFunc) (interface{}, error) {
    f.lock.Lock()
    defer f.lock.Unlock()

    for {
        for len(f.queue) == 0 {
            if f.IsClosed() {
                return nil, ErrFIFOClosed
            }
            f.cond.Wait()
        }

        id := f.queue[0]
        f.queue = f.queue[1:]

        if f.initialPopulationCount > 0 {
            f.initialPopulationCount--
        }

        item, ok := f.items[id]
        if !ok {
            continue
        }

        delete(f.items, id)
        err := process(item)

        if e, ok := err.(ErrRequeue); ok {
            f.addIfNotPresent(id, item)
            err = e.Err
        }

        return item, err
    }
}
```

## 7. 本地缓存 Indexer {/* #本地缓存-indexer */}

Indexer 提供了支持索引的本地缓存实现：

### 7.1 核心结构 {/* #核心结构 */}

以下是相关的代码示例：

```go
type threadSafeMap struct {
    lock     sync.RWMutex
    items    map[string]interface{}  // 对象存储
    indexers Indexers               // 索引函数映射
    indices  Indices                // 索引数据
}

type Indexers map[string]IndexFunc  // 索引名称 -> 索引函数
type Indices map[string]Index       // 索引名称 -> 索引数据
type Index map[string]sets.String   // 索引值 -> 对象键集合
```

### 7.2 索引维护 {/* #索引维护 */}

以下是相关的代码示例：

```go
func (c *threadSafeMap) updateIndices(oldObj interface{}, newObj interface{}, key string) {
    // 删除旧对象的索引
    if oldObj != nil {
        c.deleteFromIndices(oldObj, key)
    }

    // 为新对象建立索引
    for name, indexFunc := range c.indexers {
        indexValues, err := indexFunc(newObj)
        if err != nil {
            panic(fmt.Errorf("unable to calculate index entry for key %q on index %q: %v", key, name, err))
        }

        index := c.indices[name]
        if index == nil {
            index = Index{}
            c.indices[name] = index
        }

        for _, indexValue := range indexValues {
            set := index[indexValue]
            if set == nil {
                set = sets.String{}
                index[indexValue] = set
            }
            set.Insert(key)
        }
    }
}
```

### 7.3 常用索引函数 {/* #常用索引函数 */}

以下是相关的代码示例：

```go
// 命名空间索引
func MetaNamespaceIndexFunc(obj interface{}) ([]string, error) {
    meta, err := meta.Accessor(obj)
    if err != nil {
        return []string{""}, fmt.Errorf("object has no meta: %v", err)
    }
    return []string{meta.GetNamespace()}, nil
}

// 标签索引示例
func LabelIndexFunc(labelKey string) IndexFunc {
    return func(obj interface{}) ([]string, error) {
        meta, err := meta.Accessor(obj)
        if err != nil {
            return []string{""}, err
        }

        labels := meta.GetLabels()
        if labels == nil {
            return []string{""}, nil
        }

        if value, exists := labels[labelKey]; exists {
            return []string{value}, nil
        }
        return []string{""}, nil
    }
}
```

## 8. 事件处理机制 {/* #事件处理机制 */}

### 8.1 HandleDeltas 方法 {/* #handledeltas-方法 */}

以下是相关的代码示例：

```go
func (s *sharedIndexInformer) HandleDeltas(obj interface{}) error {
    s.blockDeltas.Lock()
    defer s.blockDeltas.Unlock()

    // 处理每个增量事件
    for _, d := range obj.(Deltas) {
        switch d.Type {
        case Sync, Added, Updated:
            isSync := d.Type == Sync

            // 更新本地缓存
            if old, exists, err := s.indexer.Get(d.Object); err == nil && exists {
                if err := s.indexer.Update(d.Object); err != nil {
                    return err
                }
                s.processor.distribute(updateNotification{oldObj: old, newObj: d.Object}, isSync)
            } else {
                if err := s.indexer.Add(d.Object); err != nil {
                    return err
                }
                s.processor.distribute(addNotification{newObj: d.Object}, isSync)
            }

        case Deleted:
            if err := s.indexer.Delete(d.Object); err != nil {
                return err
            }
            s.processor.distribute(deleteNotification{oldObj: d.Object}, false)
        }
    }
    return nil
}
```

### 8.2 SharedProcessor 事件分发 {/* #sharedprocessor-事件分发 */}

以下是相关的代码示例：

```go
func (p *sharedProcessor) distribute(obj interface{}, sync bool) {
    p.listenersLock.RLock()
    defer p.listenersLock.RUnlock()

    if sync {
        // 同步事件只分发给需要重同步的监听器
        for _, listener := range p.syncingListeners {
            listener.add(obj)
        }
    } else {
        // 普通事件分发给所有监听器
        for _, listener := range p.listeners {
            listener.add(obj)
        }
    }
}
```

## 9. 最佳实践 {/* #最佳实践 */}

### 9.1 合理设置重同步周期 {/* #合理设置重同步周期 */}

以下是相关的代码示例：

```go
// 根据业务需求设置合适的重同步周期
factory := kubeinformers.NewSharedInformerFactory(client, 30*time.Second)

// 为特定资源设置不同的重同步周期
factory = kubeinformers.NewSharedInformerFactoryWithOptions(
    client,
    30*time.Second,
    kubeinformers.WithCustomResyncConfig(map[v1.Object]time.Duration{
        &appsv1.Deployment{}: 10 * time.Minute,
        &corev1.Pod{}:        5 * time.Minute,
    }),
)
```

### 9.2 优雅的错误处理 {/* #优雅的错误处理 */}

以下是相关的代码示例：

```go
deploymentInformer.Informer().AddEventHandler(cache.ResourceEventHandlerFuncs{
    AddFunc: func(obj interface{}) {
        deployment, ok := obj.(*appsv1.Deployment)
        if !ok {
            utilruntime.HandleError(fmt.Errorf("expected Deployment, got %T", obj))
            return
        }
        // 处理逻辑
    },
    UpdateFunc: func(oldObj, newObj interface{}) {
        // 确保对象类型正确
        oldDeployment, ok := oldObj.(*appsv1.Deployment)
        if !ok {
            return
        }
        newDeployment, ok := newObj.(*appsv1.Deployment)
        if !ok {
            return
        }

        // 避免处理无意义的更新
        if oldDeployment.ResourceVersion == newDeployment.ResourceVersion {
            return
        }

        // 处理逻辑
    },
})
```

### 9.3 使用 Lister 进行高效查询 {/* #使用-lister-进行高效查询 */}

以下是具体的使用方法：

```go
// 使用 Lister 从本地缓存查询，避免直接调用 API Server
deploymentLister := factory.Apps().V1().Deployments().Lister()

// 查询特定命名空间的资源
deployments, err := deploymentLister.Deployments("default").List(labels.Everything())

// 查询具有特定标签的资源
selector, _ := labels.Parse("app=nginx")
deployments, err := deploymentLister.List(selector)
```

## 10. 总结 {/* #总结 */}

client-go 的 informer 机制通过精巧的设计实现了高效的资源监听和本地缓存：

1. **SharedInformerFactory** 统一管理多个资源的 informer，避免重复创建
2. **Reflector** 负责与 API Server 交互，实现 List & Watch 操作
3. **DeltaFIFO** 作为事件队列，保证事件处理的顺序性和可靠性
4. **Indexer** 提供高效的本地缓存和索引查询能力
5. **SharedProcessor** 实现事件的多路分发

理解这些组件的协作机制，有助于我们更好地使用 client-go 构建稳定高效的 Kubernetes 控制器。
