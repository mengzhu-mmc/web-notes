# 手写 Promise 完整实现

> 面试高频：Promise 核心原理 + all / race / allSettled / any 完整手写
> 配套：[手写Promise并发控制](./手写Promise并发控制.md)（limitConcurrency 池——"几个一起跑"）、[Promise.try与withResolvers](../02-JavaScript/05-异步编程/Promise.try与withResolvers.md)（ES2024/2025 新入口）

---

## 零、Promise 核心实现（then / catch / finally）

```javascript
const PENDING = "pending";
const FULFILLED = "fulfilled";
const REJECTED = "rejected";

class MyPromise {
  constructor(executor) {
    this.state = PENDING;
    this.value = undefined;
    this.reason = undefined;
    this.onFulfilledCallbacks = [];
    this.onRejectedCallbacks = [];

    const resolve = (value) => {
      if (this.state === PENDING) {
        this.state = FULFILLED;
        this.value = value;
        this.onFulfilledCallbacks.forEach((fn) => fn());
      }
    };

    const reject = (reason) => {
      if (this.state === PENDING) {
        this.state = REJECTED;
        this.reason = reason;
        this.onRejectedCallbacks.forEach((fn) => fn());
      }
    };

    try {
      executor(resolve, reject);
    } catch (error) {
      reject(error);
    }
  }

  then(onFulfilled, onRejected) {
    // 值穿透处理
    onFulfilled =
      typeof onFulfilled === "function" ? onFulfilled : (value) => value;
    onRejected =
      typeof onRejected === "function"
        ? onRejected
        : (reason) => {
            throw reason;
          };

    const promise2 = new MyPromise((resolve, reject) => {
      const handleFulfilled = () => {
        setTimeout(() => {
          try {
            const x = onFulfilled(this.value);
            resolvePromise(promise2, x, resolve, reject);
          } catch (error) {
            reject(error);
          }
        }, 0);
      };

      const handleRejected = () => {
        setTimeout(() => {
          try {
            const x = onRejected(this.reason);
            resolvePromise(promise2, x, resolve, reject);
          } catch (error) {
            reject(error);
          }
        }, 0);
      };

      if (this.state === FULFILLED) handleFulfilled();
      else if (this.state === REJECTED) handleRejected();
      else {
        this.onFulfilledCallbacks.push(handleFulfilled);
        this.onRejectedCallbacks.push(handleRejected);
      }
    });

    return promise2;
  }

  catch(onRejected) {
    return this.then(null, onRejected);
  }

  finally(onFinally) {
    return this.then(
      (value) => MyPromise.resolve(onFinally()).then(() => value),
      (reason) =>
        MyPromise.resolve(onFinally()).then(() => {
          throw reason;
        }),
    );
  }

  static resolve(value) {
    if (value instanceof MyPromise) return value;
    return new MyPromise((resolve) => resolve(value));
  }

  static reject(reason) {
    return new MyPromise((_, reject) => reject(reason));
  }
}

// 处理 then 返回值（支持链式调用）
function resolvePromise(promise2, x, resolve, reject) {
  if (promise2 === x) return reject(new TypeError("Chaining cycle detected"));

  if (x !== null && (typeof x === "object" || typeof x === "function")) {
    let called = false;
    try {
      const then = x.then;
      if (typeof then === "function") {
        then.call(
          x,
          (y) => {
            if (!called) {
              called = true;
              resolvePromise(promise2, y, resolve, reject);
            }
          },
          (r) => {
            if (!called) {
              called = true;
              reject(r);
            }
          },
        );
      } else {
        resolve(x);
      }
    } catch (error) {
      if (!called) {
        called = true;
        reject(error);
      }
    }
  } else {
    resolve(x);
  }
}
```

### Promise 核心要点

1. **三种状态**：pending → fulfilled/rejected（不可逆）
2. **then 链式调用**：每次返回新的 Promise
3. **值穿透**：then 不传函数参数会透传值/错误
4. **微任务**：Promise 回调是微任务，优先级高于宏任务（setTimeout）

---

## 一、Promise.all — 全部成功才成功

```javascript
Promise.myAll = function (promises) {
  if (!Array.isArray(promises)) {
    return Promise.reject(new TypeError("参数必须是数组"));
  }

  return new Promise((resolve, reject) => {
    const results = [];
    let count = 0;
    const len = promises.length;

    if (len === 0) {
      resolve(results);
      return;
    }

    promises.forEach((promise, index) => {
      Promise.resolve(promise).then(
        (value) => {
          results[index] = value; // 保持顺序
          count++;
          if (count === len) resolve(results);
        },
        (reason) => reject(reason), // 任意一个失败立即 reject
      );
    });
  });
};

// 测试
Promise.myAll([
  Promise.resolve(1),
  Promise.resolve(2),
  3, // 普通值也支持
]).then(console.log); // [1, 2, 3]

Promise.myAll([Promise.resolve(1), Promise.reject("error")]).catch(console.log); // 'error'
```

### 关键细节

**为什么用 `Promise.resolve(promise)` 而不是 `promise.then()`？**

`Promise.resolve()` 统一处理同步值和 Promise。直接调用 `promise.then()` 当传入普通值时会报 TypeError。

**为什么必须用 `count` 计数器而不是 `results.length`？**

数组的稀疏性：`results[2] = 'c'` 赋值后 `results.length` 已经是 3，但前两个还没完成。`count` 每完成一个才 +1，准确表示完成数量。

---

## 二、Promise.race — 谁先决议用谁

```javascript
Promise.myRace = function (promises) {
  if (!Array.isArray(promises)) {
    return Promise.reject(new TypeError("参数必须是数组"));
  }

  return new Promise((resolve, reject) => {
    promises.forEach((promise) => {
      // 第一个决议（成功或失败）就决定结果，后续的 resolve/reject 无效
      Promise.resolve(promise).then(resolve, reject);
    });
  });
};

// 应用场景：超时控制
function withTimeout(promise, ms) {
  const timeout = new Promise((_, reject) =>
    setTimeout(() => reject(new Error(`超时 ${ms}ms`)), ms),
  );
  return Promise.race([promise, timeout]);
}
```

> [!NOTE]
> race 的"短跑"秘密：Promise 天然只 settle 一次，第一个决议后，后续 `then(resolve, reject)` 回调全部被自动忽略——所以这里不用写任何计数器。超时竞速的坑：上面 `withTimeout` 在任务失败时也会走 reject（语义正确），但若想要"超时才报错、任务失败另有处理"，应让超时分支 resolve 哨兵值（如 `Symbol.timeout`）再由调用方区分，否则正常业务错误和超时会混在一个 catch 里。

---

## 三、Promise.allSettled — 全部决议（ES2020）

```javascript
Promise.myAllSettled = function (promises) {
  if (!Array.isArray(promises)) {
    return Promise.reject(new TypeError("参数必须是数组"));
  }

  return new Promise((resolve) => {
    const results = [];
    let count = 0;
    const len = promises.length;

    if (len === 0) {
      resolve(results);
      return;
    }

    promises.forEach((promise, index) => {
      Promise.resolve(promise).then(
        (value) => {
          results[index] = { status: "fulfilled", value };
          if (++count === len) resolve(results);
        },
        (reason) => {
          results[index] = { status: "rejected", reason };
          if (++count === len) resolve(results); // 注意：永远 resolve，不 reject
        },
      );
    });
  });
};

// 测试
Promise.myAllSettled([
  Promise.resolve(1),
  Promise.reject("err"),
  Promise.resolve(3),
]).then(console.log);
// [
//   { status: 'fulfilled', value: 1 },
//   { status: 'rejected', reason: 'err' },
//   { status: 'fulfilled', value: 3 }
// ]
```

**与 Promise.all 的区别**：allSettled 永远 resolve（返回每个 Promise 的状态和结果），适合批量操作"需要知道每个结果"的场景；all 只要有一个失败就立即 reject。

---

## 四、Promise.any — 谁先成功用谁（ES2021）

```javascript
Promise.myAny = function (promises) {
  if (!Array.isArray(promises)) {
    return Promise.reject(new TypeError("参数必须是数组"));
  }

  return new Promise((resolve, reject) => {
    const errors = [];
    let count = 0;
    const len = promises.length;

    if (len === 0) {
      reject(new AggregateError([], "All promises were rejected"));
      return;
    }

    promises.forEach((promise, index) => {
      Promise.resolve(promise).then(
        (value) => resolve(value), // 任意成功就 resolve
        (reason) => {
          errors[index] = reason;
          if (++count === len) {
            // 全部失败才 reject，抛出 AggregateError
            reject(new AggregateError(errors, "All promises were rejected"));
          }
        },
      );
    });
  });
};
```

---

## 五、四种方法对比

| 方法 | 成功条件 | 失败条件 | 结果 |
| --- | --- | --- | --- |
| `Promise.all` | 全部成功 | 任意失败 | 成功值数组 / 第一个失败原因 |
| `Promise.race` | 最快决议（成功或失败） | 同左 | 最快的那个结果 |
| `Promise.allSettled` | 全部决议（永不失败） | — | 每个结果的 `{status, value/reason}` |
| `Promise.any` | 任意成功 | 全部失败 | 最快成功的值 / `AggregateError` |

### 选择指南

- 需要**全部成功才有意义**（如并行获取必要数据）→ `Promise.all`
- 需要**知道每个结果**（如批量操作，部分失败也 OK）→ `Promise.allSettled`
- 需要**最快的那个**（如多个备用接口，竞速）→ `Promise.race`
- 需要**任意成功**（如多 CDN 切换，哪个好用哪个）→ `Promise.any`

---

## 六、变体追问（面试加分层）

**Q：不用计数器/索引能实现 all 吗？**
可以：先 `Promise.allSettled` 跑完，再检查有没有 `rejected` 有则 `reject`。语义正确，但**放弃了 fail-fast**——其余任务仍会跑完才结束。答出思路 + 主动指出这个差异，比死记实现更加分。

**Q：传入的不是 Promise 而是 thenable？**
每个实现里第一层 `Promise.resolve(item)` 已经处理：对带 `then` 方法的对象会做"采用"（adoption，见第零节 `resolvePromise`），等它 settle 再继续。这也是不能直接 `item.then()` 的原因——普通值没有 `then` 方法会直接 TypeError。

**Q：怎么中断 all / 并发任务？**
Promise 协议里没有 cancel。标准做法是配 `AbortController`：把 `signal` 传进每个任务，"中断"实际是任务自己以 `AbortError` reject，聚合层照常走失败分支。批量任务的中断与并发数收缩，见 [手写Promise并发控制](./手写Promise并发控制.md) 的取消扩展节。
