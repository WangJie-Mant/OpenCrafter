# Go 基础练习

这个目录有自己的 `go.mod`。每个主题可以放在一个 Go 包里，题目代码放在普通 `.go` 文件里，验收用例放在同目录的 `_test.go` 文件里。

## 第一题 · 只累加正数

在 [sum.go](basics/sum.go) 里修改 `SumPositive`。它接收一个整数切片，返回所有大于零的元素之和。空切片或没有正数时返回 0。这个练习会用到函数、切片、`for range` 和 `if`。

从项目根目录运行：

```sh
cd go-learning
../.tools/go/bin/go test -v ./...
```

起始代码会累加所有元素，因此 `mixed` 和 `all negative` 两个用例会失败。完成题目后再次运行，目标是让四个用例全部通过。

语法可以配合 [A Tour of Go](https://go.dev/tour/welcome/1) 学习，测试写法见 [Go 官方测试教程](https://go.dev/doc/tutorial/add-a-test)。
